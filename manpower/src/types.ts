// Core data model. Mirrors supabase/schema.sql so the store can move to a database later.

export type ISODate = string // 'YYYY-MM-DD'

export interface SkillLevel {
  id: string
  name: string // e.g. Apprentice, Journeyman, Foreman
  order: number
}

export interface AvailabilityType {
  id: string
  name: string // e.g. PTO, Sick, Training – defined by each contractor
  color: string
  reducesCapacity: boolean // counts against available hours in the forecast
  requiresApproval: boolean // crew requests start as pending
}

export type AppRole = 'admin' | 'pm' | 'foreman' | 'crew'

export interface Person {
  id: string
  name: string
  skillId: string
  crewId: string | null
  role: AppRole
  phone?: string
  email?: string
  startDate: ISODate // hire date (future = planned hire)
  endDate?: ISODate | null // termination / end of contract
  planned?: boolean // a hire you are planning, not yet on payroll
  linked?: boolean // has signed in to the app (read-only, set by the server)
}

export interface Crew {
  id: string
  name: string
  foremanId: string | null
}

export type ProjectStatus = 'awarded' | 'pipeline' | 'scenario' | 'complete'

export interface Task {
  id: string
  name: string
  start: ISODate
  end: ISODate
}

export interface Phase {
  id: string
  name: string // e.g. Wall rough
  costCode: string
  start: ISODate
  end: ISODate
  hours: Record<string, number> // estimated man-hours by skill level id
  tasks: Task[]
}

export interface Project {
  id: string
  name: string
  gc: string // general contractor (the customer)
  number?: string
  location?: string
  status: ProjectStatus
  winProbability: number // 0-100, used for pipeline weighting
  color: string
  phases: Phase[]
}

export interface Assignment {
  id: string
  personId: string
  projectId: string
  phaseId: string | null
  start: ISODate
  end: ISODate
  allocation: number // percent of the person's week, 1-100 (foremen can split across jobs)
}

export type RequestStatus = 'approved' | 'pending' | 'denied'

export interface AvailabilityEntry {
  id: string
  personId: string
  typeId: string
  start: ISODate
  end: ISODate
  status: RequestStatus
  note?: string
}

export interface Settings {
  companyName: string
  hoursPerDay: number
  workDays: number[] // 1=Mon … 5=Fri (0=Sun, 6=Sat)
  surplusThreshold: number // percent of supply idle before flagging surplus
}

export interface DB {
  settings: Settings
  skills: SkillLevel[]
  availabilityTypes: AvailabilityType[]
  people: Person[]
  crews: Crew[]
  projects: Project[]
  assignments: Assignment[]
  availability: AvailabilityEntry[]
}
