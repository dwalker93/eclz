"use client"

import { MaterialsScreen } from "@/components/school/materials-screen"
import { StudentPage } from "@/components/school/portal-page"

export function StudentMaterials() {
  return (
    <StudentPage title="Learning Materials" description="Recordings, files and books for your courses, and what is on sale at your branch.">
      {(base) => <MaterialsScreen base={base} />}
    </StudentPage>
  )
}
