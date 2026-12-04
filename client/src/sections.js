// UI configuration for each profile section. Keys match the API.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonth(value) {
  if (!value) return '';
  const [y, m] = value.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

export function formatRange(start, end, ongoingLabel = 'Present') {
  if (!start && !end) return '';
  if (!start) return formatMonth(end);
  return `${formatMonth(start)} – ${end ? formatMonth(end) : ongoingLabel}`;
}

export const SECTIONS = [
  {
    key: 'experiences',
    title: 'Work experience',
    singular: 'experience',
    empty: 'No work experience added yet.',
    fields: [
      { key: 'title', label: 'Job title', required: true, placeholder: 'Software Engineer' },
      { key: 'company', label: 'Company', required: true },
      { key: 'location', label: 'Location', placeholder: 'Berlin, Germany / Remote' },
      {
        key: 'employmentType', label: 'Employment type', type: 'select',
        options: ['', 'Full-time', 'Part-time', 'Contract', 'Freelance', 'Internship', 'Working student'],
      },
      { key: 'startDate', label: 'Start', type: 'month', required: true, half: true },
      { key: 'endDate', label: 'End', type: 'month', half: true, ongoing: 'I currently work here' },
      { key: 'description', label: 'Responsibilities & achievements', type: 'textarea' },
    ],
    card: (e) => ({
      title: e.title,
      subtitle: [e.company, e.employmentType].filter(Boolean).join(' · '),
      meta: [formatRange(e.startDate, e.endDate), e.location].filter(Boolean).join(' · '),
      body: e.description,
    }),
  },
  {
    key: 'education',
    title: 'Education',
    singular: 'education',
    empty: 'No education added yet.',
    fields: [
      { key: 'school', label: 'School / University', required: true },
      { key: 'degree', label: 'Degree / Diploma', required: true, placeholder: 'B.Sc., High school diploma…' },
      { key: 'field', label: 'Field of study', placeholder: 'Computer Science' },
      { key: 'location', label: 'Location' },
      { key: 'startDate', label: 'Start', type: 'month', half: true },
      { key: 'endDate', label: 'End (or expected)', type: 'month', half: true },
      { key: 'grade', label: 'Grade / GPA' },
      { key: 'description', label: 'Notes (thesis, honours, activities)', type: 'textarea' },
    ],
    card: (e) => ({
      title: e.school,
      subtitle: [e.degree, e.field].filter(Boolean).join(', '),
      meta: [formatRange(e.startDate, e.endDate), e.location, e.grade && `Grade: ${e.grade}`]
        .filter(Boolean).join(' · '),
      body: e.description,
    }),
  },
  {
    key: 'projects',
    title: 'Projects',
    singular: 'project',
    empty: 'No projects added yet.',
    fields: [
      { key: 'name', label: 'Project name', required: true },
      { key: 'role', label: 'Your role', placeholder: 'Solo developer, Team lead…' },
      { key: 'url', label: 'Link', type: 'url', placeholder: 'https://github.com/…' },
      { key: 'technologies', label: 'Technologies', type: 'tags', placeholder: 'Vue, Node.js, MongoDB' },
      { key: 'startDate', label: 'Start', type: 'month', half: true },
      { key: 'endDate', label: 'End', type: 'month', half: true, ongoing: 'Ongoing' },
      { key: 'description', label: 'Description', type: 'textarea' },
    ],
    card: (e) => ({
      title: e.name,
      subtitle: e.role,
      meta: formatRange(e.startDate, e.endDate, 'Ongoing'),
      body: e.description,
      tags: e.technologies,
      link: e.url,
    }),
  },
];
