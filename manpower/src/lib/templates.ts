// Standard electrical phases (project → phase → task). Cost codes follow CSI MasterFormat Division 26/28.
// start/end are fractions of the project duration; share is the fraction of total man-hours.
export const ELECTRICAL_PHASES = [
  { name: 'Underground / slab', costCode: '26-0500', start: 0, end: 0.15, share: 0.08 },
  { name: 'Wall rough', costCode: '26-0510', start: 0.1, end: 0.4, share: 0.22 },
  { name: 'Ceiling rough', costCode: '26-0520', start: 0.25, end: 0.55, share: 0.18 },
  { name: 'Gear / switchgear', costCode: '26-2400', start: 0.45, end: 0.65, share: 0.08 },
  { name: 'Wire pull', costCode: '26-0519', start: 0.5, end: 0.75, share: 0.18 },
  { name: 'Fixtures & trim', costCode: '26-5100', start: 0.7, end: 0.92, share: 0.18 },
  { name: 'Testing & commissioning', costCode: '26-0800', start: 0.88, end: 0.97, share: 0.05 },
  { name: 'Punch & closeout', costCode: '26-0900', start: 0.95, end: 1, share: 0.03 },
] as const

/** Extra phases a contractor may add by hand. */
export const OTHER_PHASES = [
  { name: 'Temporary power', costCode: '26-0100' },
  { name: 'Site lighting', costCode: '26-5600' },
  { name: 'Fire alarm', costCode: '28-3100' },
  { name: 'Low voltage / data', costCode: '27-1000' },
  { name: 'Generator / ATS', costCode: '26-3200' },
  { name: 'Duct bank', costCode: '26-0543' },
]

export const PROJECT_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
