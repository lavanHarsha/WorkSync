import { POLLED_APPS, pollTrigger } from '../integrations/triggers';
import { IWorkflow, Workflow } from '../models/Workflow';
import { acceptExecution, dispatchExecutions } from './executionDispatch';
import logger from '../utils/logger';

function cursorFilter(workflow: IWorkflow) {
  const revision = workflow.cursorRevision ?? 0;
  return {
    _id: workflow._id,
    enabled: true,
    ...(revision === 0
      ? { $or: [{ cursorRevision: 0 }, { cursorRevision: { $exists: false } }] }
      : { cursorRevision: revision }),
  };
}

async function pollWorkflow(workflow: IWorkflow) {
  const filter = cursorFilter(workflow);
  try {
    const { events, state } = await pollTrigger(workflow);
    if (!await Workflow.exists(filter)) return { eventsFound: 0, executions: [], lastError: null };

    const executions = [];
    for (const event of events) {
      const run = await acceptExecution({
        workflowId: workflow._id.toString(),
        userId: workflow.userId.toString(),
        source: 'poll',
        eventKey: JSON.stringify([workflow.trigger.app, event.key]),
        triggerData: event.data,
        useExactTriggerData: true,
      });
      executions.push({ jobId: run.jobId, executionId: run._id.toString() });
    }

    await Workflow.updateOne(filter, {
      $set: { triggerState: { ...state, lastPolledAt: new Date().toISOString(), lastError: null } },
      $inc: { cursorRevision: 1 },
    });
    return { eventsFound: events.length, executions, lastError: null };
  } catch (error) {
    await Workflow.updateOne(filter, {
      $set: {
        'triggerState.lastPolledAt': new Date().toISOString(),
        'triggerState.lastError': 'Polling failed. Check the connection and trigger configuration.',
      },
    });
    throw error;
  }
}

export async function runTriggerPoll() {
  const workflows = await Workflow.find({ enabled: true, sandbox: { $ne: true }, 'trigger.app': { $in: [...POLLED_APPS] } });
  let accepted = 0;
  let failed = 0;
  for (const workflow of workflows) {
    try {
      accepted += (await pollWorkflow(workflow)).executions.length;
    } catch (error) {
      failed++;
      logger.warn({ workflowId: workflow.id, app: workflow.trigger.app, errorName: (error as Error).name }, 'Trigger poll failed');
    }
  }
  if (accepted > 0) await dispatchExecutions();
  return { polled: workflows.length, accepted, failed };
}

export async function pollWorkflowNow(workflowId: string, userId: string) {
  const workflow = await Workflow.findOne({ _id: workflowId, userId, enabled: true, sandbox: { $ne: true } });
  if (!workflow) throw new Error('Active workflow not found');
  const result = await pollWorkflow(workflow);
  if (result.executions.length > 0) await dispatchExecutions();
  return result;
}
