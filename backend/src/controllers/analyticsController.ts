import { Response, NextFunction } from 'express';
import { Workflow } from '../models/Workflow';
import { Execution } from '../models/Execution';
import { AuthRequest } from '../middleware/auth';

export const getDashboardStats = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.id;

    // Workflow counts
    const totalWorkflows = await Workflow.countDocuments({ userId });
    const activeWorkflows = await Workflow.countDocuments({ userId, enabled: true });
    const inactiveWorkflows = totalWorkflows - activeWorkflows;

    // Execution counts
    const visible = { userId, clearedAt: null };
    const totalExecutions = await Execution.countDocuments(visible);
    const successfulExecutions = await Execution.countDocuments({ ...visible, status: { $in: ['success', 'succeeded'] } });
    const failedExecutions = await Execution.countDocuments({ ...visible, status: 'failed' });
    const skippedExecutions = await Execution.countDocuments({ ...visible, status: 'skipped' });

    // Recent workflows
    const recentWorkflows = await Workflow.find({ userId })
      .sort({ updatedAt: -1 })
      .limit(5);

    // Recent executions
    const recentExecutions = await Execution.find(visible)
      .select('-attempts')
      .populate('workflowId', 'name trigger.app trigger.event action.app action.action')
      .sort({ startedAt: -1 })
      .limit(6);

    // Activity over last 7 days for the chart
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const executionsLast7Days = await Execution.find({
      ...visible,
      startedAt: { $gte: sevenDaysAgo },
    }).select('startedAt status');

    // Group by day format 'YYYY-MM-DD'
    const daysMap: Record<string, { date: string; day: string; success: number; failed: number; skipped: number; total: number }> = {};
    for (let i = 0; i < 7; i++) {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      const key = d.toISOString().split('T')[0];
      const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
      daysMap[key] = { date: key, day: dayName, success: 0, failed: 0, skipped: 0, total: 0 };
    }

    executionsLast7Days.forEach((exec) => {
      const key = new Date(exec.startedAt).toISOString().split('T')[0];
      if (daysMap[key]) {
        daysMap[key].total += 1;
        if (exec.status === 'success' || exec.status === 'succeeded') daysMap[key].success += 1;
        else if (exec.status === 'failed') daysMap[key].failed += 1;
        else if (exec.status === 'skipped') daysMap[key].skipped += 1;
      }
    });

    const activityChart = Object.values(daysMap);

    // Success rate percentage
    const successRate = totalExecutions > 0 
      ? Math.round((successfulExecutions / totalExecutions) * 100) 
      : 0;

    res.status(200).json({
      success: true,
      stats: {
        totalWorkflows,
        activeWorkflows,
        inactiveWorkflows,
        totalExecutions,
        successfulExecutions,
        failedExecutions,
        skippedExecutions,
        successRate,
      },
      recentWorkflows,
      recentExecutions,
      activityChart,
    });
  } catch (error) {
    next(error);
  }
};
