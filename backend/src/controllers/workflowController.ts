import { Request, Response, NextFunction } from 'express';
import { createHash } from 'node:crypto';
import { Workflow } from '../models/Workflow';
import { Execution } from '../models/Execution';
import { AuthRequest } from '../middleware/auth';
import { scheduleRepeatableJob, removeScheduledJob } from '../queues/executionQueue';
import { ExecutionEngine } from '../services/executionEngine';
import { scheduleFrequencyToCron } from '../services/schedulerHelper';
import { hmacSha256Hex, safeEqual } from '../utils/crypto';
import { acceptExecution, dispatchExecutions, EventPayloadConflict } from '../services/executionDispatch';
import logger from '../utils/logger';

const SIGNATURE_HEADER = 'x-worksync-signature';

export const getWorkflows = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const { status, search, sort } = req.query;

    const query: any = { userId };

    if (status === 'active') {
      query.enabled = true;
    } else if (status === 'inactive') {
      query.enabled = false;
    }

    if (search && typeof search === 'string') {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { 'trigger.app': { $regex: search, $options: 'i' } },
        { 'action.app': { $regex: search, $options: 'i' } },
      ];
    }

    let sortOptions: any = { createdAt: -1 };
    if (sort === 'lastExecuted') {
      sortOptions = { lastExecutedAt: -1 };
    } else if (sort === 'name') {
      sortOptions = { name: 1 };
    } else if (sort === 'executions') {
      sortOptions = { executionCount: -1 };
    }

    const workflows = await Workflow.find(query).sort(sortOptions);

    res.status(200).json({
      success: true,
      count: workflows.length,
      workflows,
    });
  } catch (error) {
    next(error);
  }
};

export const getWorkflowById = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    // Select the secret so owners can retrieve it; saving backfills it for legacy webhook workflows
    const workflow = await Workflow.findOne({ _id: req.params.id, userId }).select('+webhookSecret');

    if (!workflow) {
      res.status(404).json({ success: false, message: 'Workflow not found' });
      return;
    }

    if (!workflow.sandbox && workflow.trigger?.app === 'webhook' && !workflow.webhookSecret) {
      await workflow.save(); // pre-save hook generates the secret
    }

    res.status(200).json({
      success: true,
      workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const createWorkflow = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const { name, description, trigger, action, conditions, enabled } = req.body;
    const demoExpiry = req.user?.demoExpiresAt;

    if (!name || !trigger || !action) {
      res.status(400).json({
        success: false,
        message: 'Workflow name, trigger configuration, and action configuration are required',
      });
      return;
    }

    if (!trigger.app || !trigger.event) {
      res.status(400).json({ success: false, message: 'Trigger must specify an app and an event' });
      return;
    }

    if (!action.app || !action.action) {
      res.status(400).json({ success: false, message: 'Action must specify an app and an action type' });
      return;
    }

    // Generate unique webhook identifier if trigger is webhook
    let webhookId = trigger.webhookId;
    if (trigger.app === 'webhook' && !webhookId) {
      webhookId = 'wh_' + Math.random().toString(36).substring(2, 14);
      trigger.webhookId = webhookId;
    }

    const workflow = await Workflow.create({
      userId,
      name,
      description: description || '',
      trigger,
      action,
      conditions: conditions || [],
      enabled: enabled !== undefined ? enabled : true,
      ...(demoExpiry ? { sandbox: true, expiresAt: new Date(demoExpiry * 1000) } : {}),
    });

    // Schedule repeatable job if trigger is schedule and enabled
    if (!workflow.sandbox && trigger.app === 'schedule' && workflow.enabled && trigger.parameters?.frequency) {
      const cronPattern = scheduleFrequencyToCron(trigger.parameters.frequency);
      await scheduleRepeatableJob(workflow._id.toString(), userId as string, cronPattern);
    }

    // Select webhookSecret so creator gets immediate access to the token/secret
    const created = await Workflow.findById(workflow._id).select('+webhookSecret');

    res.status(201).json({
      success: true,
      message: 'Workflow created successfully',
      workflow: created || workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const updateWorkflow = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const { name, description, trigger, action, conditions, enabled } = req.body;

    const workflow = await Workflow.findOne({ _id: req.params.id, userId }).select('+webhookSecret');
    if (!workflow) {
      res.status(404).json({ success: false, message: 'Workflow not found' });
      return;
    }

    const oldTriggerApp = workflow.trigger.app;
    const oldFrequency = workflow.trigger.parameters?.frequency;
    const wasEnabled = workflow.enabled;

    if (name) workflow.name = name;
    if (description !== undefined) workflow.description = description;
    if (trigger) {
      if (trigger.app === 'webhook' && !trigger.webhookId && !workflow.trigger.webhookId) {
        trigger.webhookId = 'wh_' + Math.random().toString(36).substring(2, 14);
      }
      const triggerChanged =
        workflow.trigger.app !== trigger.app ||
        workflow.trigger.event !== trigger.event ||
        JSON.stringify(workflow.trigger.parameters || {}) !== JSON.stringify(trigger.parameters || {});
      workflow.trigger = trigger;
      if (triggerChanged) {
        workflow.triggerState = {}; // new trigger config => start watching from now, no backfill
        workflow.markModified('triggerState');
      }
    }
    if (action) workflow.action = action;
    if (conditions !== undefined) workflow.conditions = conditions;
    if (enabled !== undefined) workflow.enabled = enabled;

    await workflow.save();

    // Handle schedule changes
    const newTriggerApp = workflow.trigger.app;
    const newFrequency = workflow.trigger.parameters?.frequency;
    const isEnabled = workflow.enabled;

    // If schedule config changed or enabled status changed, update the repeatable job
    if (!workflow.sandbox && newTriggerApp === 'schedule') {
      if (!isEnabled || (oldTriggerApp === 'schedule' && oldFrequency !== newFrequency)) {
        // Remove old schedule
        await removeScheduledJob(workflow._id.toString());
      }

      if (isEnabled && newFrequency) {
        // Add new schedule
        const cronPattern = scheduleFrequencyToCron(newFrequency);
        await scheduleRepeatableJob(workflow._id.toString(), userId as string, cronPattern);
      }
    } else if (!workflow.sandbox && oldTriggerApp === 'schedule') {
      // Switched away from schedule trigger, remove the job
      await removeScheduledJob(workflow._id.toString());
    }

    res.status(200).json({
      success: true,
      message: 'Workflow updated successfully',
      workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteWorkflow = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const workflow = await Workflow.findOneAndDelete({ _id: req.params.id, userId });

    if (!workflow) {
      res.status(404).json({ success: false, message: 'Workflow not found' });
      return;
    }

    // Remove scheduled job if it's a schedule trigger
    if (!workflow.sandbox && workflow.trigger.app === 'schedule') {
      await removeScheduledJob(workflow._id.toString());
    }

    await Execution.updateMany({ workflowId: workflow._id, clearedAt: null }, { $set: { clearedAt: new Date() } });

    res.status(200).json({
      success: true,
      message: 'Workflow and associated execution history deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const toggleWorkflow = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const workflow = await Workflow.findOne({ _id: req.params.id, userId });

    if (!workflow) {
      res.status(404).json({ success: false, message: 'Workflow not found' });
      return;
    }

    workflow.enabled = !workflow.enabled;
    if (workflow.enabled) {
      // Don't replay everything that happened while paused
      workflow.triggerState = {};
      workflow.markModified('triggerState');
    }
    await workflow.save();

    // Handle schedule trigger toggle
    if (!workflow.sandbox && workflow.trigger.app === 'schedule' && workflow.trigger.parameters?.frequency) {
      if (workflow.enabled) {
        // Enable: add repeatable job
        const cronPattern = scheduleFrequencyToCron(workflow.trigger.parameters.frequency);
        await scheduleRepeatableJob(workflow._id.toString(), userId as string, cronPattern);
      } else {
        // Disable: remove repeatable job
        await removeScheduledJob(workflow._id.toString());
      }
    }

    res.status(200).json({
      success: true,
      message: `Workflow ${workflow.enabled ? 'activated' : 'paused'} successfully`,
      enabled: workflow.enabled,
      workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const duplicateWorkflow = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const original = await Workflow.findOne({ _id: req.params.id, userId });

    if (!original) {
      res.status(404).json({ success: false, message: 'Workflow not found' });
      return;
    }

    const isWebhook = original.trigger.app === 'webhook';
    const newWebhookId = isWebhook ? 'wh_' + Math.random().toString(36).substring(2, 14) : undefined;
    const rawTrigger = typeof (original.trigger as any).toObject === 'function'
      ? (original.trigger as any).toObject()
      : { ...original.trigger };
    const clonedTriggerParams = rawTrigger.parameters && typeof rawTrigger.parameters === 'object'
      ? { ...rawTrigger.parameters }
      : {};
    if (isWebhook && newWebhookId) {
      clonedTriggerParams.webhookId = newWebhookId;
    }

    const rawAction = typeof (original.action as any).toObject === 'function'
      ? (original.action as any).toObject()
      : { ...original.action };

    const clonedConditions = (original.conditions || []).map((c: any) => ({
      field: c.field,
      operator: c.operator,
      value: c.value,
    }));

    const cloned = await Workflow.create({
      userId,
      name: `${original.name} (Copy)`,
      description: original.description,
      trigger: {
        app: rawTrigger.app,
        event: rawTrigger.event,
        parameters: clonedTriggerParams,
        ...(newWebhookId ? { webhookId: newWebhookId } : {}),
      },
      action: {
        app: rawAction.app,
        action: rawAction.action,
        parameters: rawAction.parameters ? { ...rawAction.parameters } : {},
      },
      conditions: clonedConditions,
      enabled: false, // Start paused
      executionCount: 0,
      sandbox: original.sandbox,
      expiresAt: original.expiresAt,
    });

    res.status(201).json({
      success: true,
      message: 'Workflow duplicated successfully',
      workflow: cloned,
    });
  } catch (error) {
    next(error);
  }
};

export const testWorkflow = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id as string;
    const workflow = await Workflow.findOne({ _id: req.params.id, userId });

    if (!workflow) {
      res.status(404).json({ success: false, message: 'Workflow not found' });
      return;
    }

    const customTriggerData = req.body?.triggerData;

    const execution = await ExecutionEngine.executeWorkflow(workflow, userId, { customTriggerData, simulate: true, returnFailure: true });

    res.status(200).json({
      success: true,
      message: execution.status === 'failed' ? 'Workflow test finished with errors' : 'Workflow test completed',
      execution,
    });
  } catch (error) {
    next(error);
  }
};

export const getWorkflowHistory = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;
    const executions = await Execution.find({ workflowId: req.params.id, userId, clearedAt: null })
      .sort({ createdAt: -1 })
      .limit(50);

    res.status(200).json({
      success: true,
      count: executions.length,
      executions,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Public Webhook Ingestion Endpoint
 * Trigger workflows dynamically from external systems!
 */
export const handleIncomingWebhook = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { webhookId } = req.params;
    const candidates = await Workflow.find({
      'trigger.webhookId': webhookId,
      enabled: true,
      'trigger.app': 'webhook',
      sandbox: { $ne: true },
    }).select('+webhookSecret');

    if (!candidates || candidates.length === 0) {
      res.status(404).json({
        success: false,
        message: 'No active workflow found matching webhook ID',
      });
      return;
    }

    // Verify HMAC-SHA256 of the raw request body against each workflow's secret
    // OR allow direct secret token via X-WorkSync-Secret header or ?secret= query param
    const signatureHeader = req.get(SIGNATURE_HEADER);
    const providedSig = signatureHeader?.replace(/^sha256=/i, '').trim();
    const providedSecret = req.get('x-worksync-secret') ?? req.query.secret;
    const rawBody = req.rawBody;

    const workflows = candidates.filter((wf) => {
      if (!wf.webhookSecret) return false;
      if (signatureHeader !== undefined) {
        return Boolean(rawBody && providedSig && /^[a-f0-9]{64}$/i.test(providedSig) &&
          safeEqual(providedSig.toLowerCase(), hmacSha256Hex(wf.webhookSecret, rawBody)));
      }
      return typeof providedSecret === 'string' && safeEqual(providedSecret.trim(), wf.webhookSecret);
    });

    if (workflows.length === 0) {
      res.status(401).json({
        success: false,
        message: 'Missing or invalid webhook authorization. Provide a valid X-WorkSync-Signature or X-WorkSync-Secret header.',
      });
      return;
    }

    const eventKey = req.get('Idempotency-Key');
    if (eventKey !== undefined && (!/^[\x21-\x7e]{1,128}$/.test(eventKey) || eventKey.includes(',') || !rawBody)) {
      res.status(400).json({ success: false, message: 'Idempotency-Key requires one visible ASCII key (1–128 characters) and a JSON body' });
      return;
    }
    const payloadHash = eventKey !== undefined && rawBody ? createHash('sha256').update(rawBody).digest('hex') : undefined;
    const results = [];
    for (const wf of workflows) {
      const run = await acceptExecution({
        workflowId: wf._id.toString(),
        userId: wf.userId.toString(),
        source: 'webhook',
        eventKey,
        payloadHash,
        triggerData: req.body,
        useExactTriggerData: true,
      });
      results.push({ jobId: run.jobId, executionId: run._id.toString() });
    }

    res.status(202).json({
      success: true,
      message: `Accepted ${results.length} workflow execution(s)`,
      jobs: results,
    });
    void dispatchExecutions().catch(() => logger.warn('Webhook executions will be picked up by the recovery dispatcher'));
  } catch (error) {
    if (error instanceof EventPayloadConflict) {
      res.status(409).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
};

/**
 * On-demand Trigger Polling Endpoint
 * POST /api/workflows/:id/poll
 */
export const pollWorkflowTrigger = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id as string;
    const { pollWorkflowNow } = await import('../services/triggerPoller');
    const result = await pollWorkflowNow(req.params.id, userId);

    res.status(200).json({
      success: true,
      message: result.eventsFound > 0
        ? `Found ${result.eventsFound} event(s) for execution`
        : 'Trigger checked. No new responses detected yet.',
      ...result,
    });
  } catch (error: any) {
    res.status(400).json({
      success: false,
      message: error?.message || 'Failed to poll trigger',
    });
  }
};
