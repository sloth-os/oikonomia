import { dayKey, shiftDay, type AgentInput, type TaskInput, type State } from '../shared.ts'
import type { Store } from './store.ts'

const team: AgentInput[] = [
  {
    name: 'Atlas',
    role: 'Project manager. Break work into concrete steps, milestones and owners.',
    specialty: 'Plan',
    avatar: 0,
  },
  {
    name: 'Nova',
    role: 'Writing partner. Draft clear, engaging copy tailored to the audience.',
    specialty: 'Write',
    avatar: 1,
  },
  {
    name: 'Sage',
    role: 'Wellness planner. Suggest practical, sustainable routines and habits.',
    specialty: 'Plan',
    avatar: 2,
  },
  {
    name: 'Finn',
    role: 'Finance analyst. Compare the given figures, flag missing amounts and check totals.',
    specialty: 'Analyze',
    avatar: 3,
  },
  {
    name: 'Echo',
    role: 'Research assistant. Distill source material and preserve key facts.',
    specialty: 'Summarize',
    avatar: 4,
  },
  {
    name: 'Pixel',
    role: 'Creative partner. Suggest distinct ideas and outline trade-offs.',
    specialty: 'Brainstorm',
    avatar: 5,
  },
  {
    name: 'Milo',
    role: 'Personal assistant. Organize household tasks and travel plans.',
    specialty: 'General',
    avatar: 6,
  },
  {
    name: 'Iris',
    role: 'Operations analyst. Identify patterns and practical next steps.',
    specialty: 'Analyze',
    avatar: 7,
  },
].map((agent) => ({ ...agent, model: 'local', dailyLimit: 30, enabled: 1 }) as AgentInput)

export function seed(db: Store, examples: boolean) {
  for (const [name, icon, color] of [
    ['Work', 'Briefcase', 'blue'],
    ['Personal', 'House', 'purple'],
    ['Health', 'Heart', 'rose'],
    ['Finance', 'Wallet', 'green'],
    ['Learning', 'Book', 'amber'],
  ]) {
    db.insert('spaces', { name, icon, color })
  }
  for (const agent of team) db.insert('agents', agent)
  if (!examples) return
  db.insert('goals', {
    name: 'Launch the new website',
    target: 'Publish the landing page, brief the team and announce the launch.',
  })
  db.insert('goals', {
    name: 'Build a consistent running habit',
    target: 'Run three times a week for eight weeks.',
  })
  const now = Date.now()
  const day = dayKey()
  const minute = 60000
  const ago = (n: number) => now - n * minute
  function example(
    title: string,
    spaceId: number,
    agentId: number | null,
    days: number,
    time: string,
    status: State,
    info: Partial<TaskInput> = {},
    result = '',
    minutes = 0,
  ) {
    const due = shiftDay(day, days) + 'T' + time
    const created = ago(Math.max(1, -days + 1) * 1440 + ((title.charCodeAt(1) * 31) % 9) * 1440)
    const updated = ago(minutes)
    const completed = status === 'done' ? updated : null
    return db.insert('tasks', {
      title,
      spaceId,
      agentId,
      due,
      status,
      created,
      updated,
      completed,
      scenario: agentId ? team[agentId - 1].specialty.replace('General', 'Plan') : 'Plan',
      target: 'Checklist',
      priority: 'Medium',
      sample: 1,
      readyAt: result ? updated : null,
      result,
      resultModel: result ? 'Example' : '',
      ...info,
    })
  }
  const launch = example('Review product launch brief', 1, 1, 0, '09:00', 'progress', {
    goalId: 1,
    priority: 'High',
    target: 'Brief',
    notes: 'Check the launch timeline, target audience and channels with the design team.',
  })
  const email = example(
    'Draft weekly team update',
    1,
    2,
    0,
    '10:30',
    'review',
    {
      goalId: 1,
      target: 'Email draft',
      notes: 'The new homepage is ready for design review. QA starts on Monday.',
    },
    'Subject: Homepage update and next steps\n\nHi team,\n\nThe new homepage is ready for design review. Please add feedback to the shared file by Friday so we can start QA on Monday.\n\nThanks,\nAlex',
    2,
  )
  example('Book a dentist appointment', 2, null, 0, '11:00', 'todo', {
    notes: 'Ask about an early appointment next week.',
  })
  const budget = example('Analyze monthly expenses', 4, 4, 0, '13:00', 'progress', {
    priority: 'High',
    target: 'Decision memo',
    notes: 'Compare groceries ($420) and transport ($130) with last month ($460 and $110).',
  })
  example('Plan a 5K training schedule', 3, 3, 0, '15:00', 'todo', { target: 'Schedule', goalId: 2 })
  const meals = example(
    'Plan meals for next week',
    2,
    7,
    0,
    '16:30',
    'review',
    { target: 'Schedule' },
    'Monday • Tomato pasta and greens\nTuesday • Tofu bowls\nWednesday • Chickpea curry\nThursday • Leftover curry\nFriday • Vegetable tacos\nWeekend • Soup, sandwiches and fresh fruit',
    42,
  )
  example('Read two chapters of Deep Work', 5, null, 0, '18:00', 'todo', { priority: 'Low' })
  example('Collect ideas for the offsite', 1, 6, 0, '19:30', 'todo', { target: 'Brief' })
  const notes = example(
    'Summarize customer interviews',
    1,
    5,
    1,
    '09:00',
    'review',
    { target: 'Brief', goalId: 1 },
    'The most common requests were simpler setup and clearer navigation. Validate both changes in the next round of user testing.',
    63,
  )
  const upcoming = [
    'Review project roadmap',
    'Order a birthday gift',
    'Prepare a mobility routine',
    'Check the savings plan',
    'Choose a language course',
    'Polish the homepage copy',
    'Plan a weekend getaway',
    'Make a grocery list',
    'Review subscriptions',
    'Try a design tutorial',
    'Create a release checklist',
    'Organize photos',
    'Choose running shoes',
    'Review quarterly budget',
    'Make a reading list',
    'Plan team retrospective',
    'Prepare for the family visit',
    'Schedule a recovery day',
    'Compare bank fees',
  ]
  upcoming.forEach((title, i) => {
    example(
      title,
      (i % 5) + 1,
      [1, 7, 3, 4, 5][i % 5],
      1 + Math.floor(i / 2),
      i % 2 ? '15:00' : '10:00',
      'todo',
      { goalId: i % 5 === 0 ? 1 : i % 5 === 2 ? 2 : null, priority: i % 3 ? 'Medium' : 'Low' },
    )
  })
  const history = [
    'Prepare sprint notes',
    'Organize errands',
    'Log training distance',
    'Reconcile receipts',
    'Summarize reading notes',
    'Write release notes',
    'Sort the family calendar',
    'Plan a morning run',
    'Update savings tracker',
    'Review course notes',
    'Check launch milestones',
    'Update packing list',
    'Track sleep quality',
    'Group recurring costs',
    'Pick a practice exercise',
  ]
  const volume = [4, 6, 3, 7, 5, 8, 4, 3, 6, 8, 6, 7, 9, 5]
  volume.forEach((n, d) => {
    const days = 13 - d
    for (let i = 0; i < n; i++) {
      const index = (d * 5 + i) % history.length
      const agentId = [1, 7, 3, 4, 5, 2, 6, 8][i % 8]
      const title = history[index]
      const finished = days ? days * 1440 + 18 * i : 80 + i * 24
      const taskId = example(
        title,
        (index % 5) + 1,
        agentId,
        -days,
        '08:00',
        'done',
        { goalId: i === 0 && d > 9 ? 1 : i === 2 && d > 10 ? 2 : null },
        '',
        finished,
      )
      db.update('tasks', taskId, { readyAt: ago(finished + ((i + d) % 4) * 720 + 10) })
      db.log(taskId, agentId, `Completed “${title}”`, ago(finished), 1)
    }
  })
  db.log(notes, 5, 'Summarized customer interviews', ago(63), 1)
  db.log(meals, 7, 'Prepared your weekly meal plan', ago(42), 1)
  db.log(launch, 1, 'Started reviewing the launch brief', ago(28), 1)
  db.log(budget, 4, 'Started analyzing monthly expenses', ago(15), 1)
  const training = db.one<{ id: number }>("SELECT id FROM tasks WHERE title='Plan a 5K training schedule'")!
  db.log(training.id, 3, 'Scheduled your 5K training task', ago(8), 1)
  db.log(email, 2, 'Drafted the weekly team update', ago(2), 1)
}
