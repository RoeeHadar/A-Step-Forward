import { learningPlanSchema, type LearningPlan, type PlanWeek, type PlanConcept } from '@asf/schemas/learning_path';
import { currentPlanWeek } from '@/lib/current-plan-week';

export type { LearningPlan, PlanWeek, PlanConcept };

export function currentActiveWeek(plan: LearningPlan): PlanWeek | undefined {
  // AS-153: the shared rule (active, else latest completed; never the first week).
  return currentPlanWeek(plan.weeks);
}

export { learningPlanSchema };
