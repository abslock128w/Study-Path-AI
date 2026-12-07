import { create } from 'zustand'
import type { Role } from '../types/index'

export type TeacherCapability = 'view_students' | 'view_subjects' | 'edit_roadmap' | 'verify_tasks' | 'view_analytics'

const permissionMatrix: Record<Extract<Role, 'class_teacher' | 'subject_teacher'>, Record<TeacherCapability, 'class' | 'subject'>> = {
  class_teacher: { view_students: 'class', view_subjects: 'class', edit_roadmap: 'class', verify_tasks: 'class', view_analytics: 'class' },
  subject_teacher: { view_students: 'subject', view_subjects: 'subject', edit_roadmap: 'subject', verify_tasks: 'subject', view_analytics: 'subject' },
}

export function permissions(role: Role, capability: TeacherCapability): 'class' | 'subject' | null {
  if (role === 'student' || role === 'admin') return null
  return permissionMatrix[role][capability]
}

interface AuthState {
  role: Role | null
  setRole: (role: Role) => void
  signOut: () => void
}

export const useAuthStore = create<AuthState>((set) => ({
  role: null,
  setRole: (role) => set({ role }),
  signOut: () => set({ role: null }),
}))
