import type { GatewaySettings, RoadmapDraft, RoadmapInput } from '../../types'

export const SYSTEM_PROMPT = `You are an academic roadmap generator for StudyPath AI. Return strict JSON only. Create focused day-by-day tasks from a student's model-predicted performance, weak areas, and available study time. Never mention a confidence score or internal model feature names.`

export async function generateRoadmapDraft(input: RoadmapInput, settings: GatewaySettings): Promise<RoadmapDraft> {
  const { studyPathService } = await import('../../services/mockService')
  return studyPathService.generateRoadmapDraft(input, settings)
}
