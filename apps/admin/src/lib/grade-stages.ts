import { stageLabel, type GradeStage } from "@/lib/students-data"

export const gradeStageOptions: { value: GradeStage; label: string }[] = [
  { value: "primary", label: stageLabel("primary") },
  { value: "junior", label: stageLabel("junior") },
  { value: "ordinary_level", label: stageLabel("ordinary_level") },
  { value: "advanced_level", label: stageLabel("advanced_level") },
]

export const gradeLevelStageFilterOptions: { value: string; label: string }[] = [{ value: "all", label: "All stages" }, ...gradeStageOptions]
