export interface PersonalInfo {
  name: string
  title: string
  portfolio: string
  linkedin: string
  about: string
}

export interface Experience {
  id: string
  company: string
  position: string
  startDate: Date
  endDate: Date | null
  location: string
  companyType: string
  description: string
  technologies: string[]
  projects: ProjectReference[]
  achievements: string[]
}

export interface Education {
  id: string
  institution: string
  degree: string
  major?: string
  startDate: Date
  endDate: Date
  location: string
}

export interface SkillCategory {
  name: string
  skills: Skill[]
  color: string
  icon: string
}

export interface Skill {
  name: string
  proficiency: number // 0-100
  yearsOfExperience: number
  projects: string[]
  category: TechCategory
}

export interface Project {
  id: string
  name: string
  description: string
  technologies: string[]
  achievements: string[]
  duration?: DateRange
  company?: string
}

export interface ProjectReference {
  projectId: string
  role: string
  impact: string
}

export interface DateRange {
  start: Date
  end: Date | null
}

export enum TechCategory {
  FRONTEND = 'frontend',
  BACKEND = 'backend',
  DATABASE = 'database',
  CLOUD = 'cloud',
  DEVOPS = 'devops',
  TESTING = 'testing',
  MOBILE = 'mobile',
  OTHER = 'other'
}
