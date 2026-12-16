import { describe, expect, it } from 'vitest'
import { createHandler } from './handlers'
import { Store } from './store'
import { dayOf } from './weeks'

function setup() {
  const store = new Store()
  store.addUser({ id: 'tom', name: 'Tom', role: 'employee', timeZone: 'Europe/London' })
  store.addUser({ id: 'reni', name: 'Reni', role: 'employee', timeZone: 'Europe/Sofia' })
  store.addUser({ id: 'max', name: 'Max', role: 'manager', timeZone: 'America/New_York' })
  return { store, handle: createHandler(store) }
}

const dayMinutes = (body: unknown) =>
  Object.fromEntries((body as { days: { date: string; minutes: number }[] }).days.map((day) => [day.date, day.minutes]))

describe('GET /api/timesheets/:userId', () => {
  it('adds up each day of the week, Monday to Sunday', () => {
    const { store, handle } = setup()
    store.addEntry({ userId: 'tom', startedAt: '2026-11-16T09:00:00Z', minutes: 120, note: 'Inventory' })
    store.addEntry({ userId: 'tom', startedAt: '2026-11-16T14:00:00Z', minutes: 60, note: 'Calls' })
    store.addEntry({ userId: 'tom', startedAt: '2026-11-20T09:00:00Z', minutes: 30, note: 'Review' })
    const response = handle({ method: 'GET', url: '/api/timesheets/tom?week=2026-W47', userId: 'tom' })
    expect(response.status).toBe(200)
    const days = dayMinutes(response.body)
    expect(Object.keys(days)).toEqual([
      '2026-11-16',
      '2026-11-17',
      '2026-11-18',
      '2026-11-19',
      '2026-11-20',
      '2026-11-21',
      '2026-11-22'
    ])
    expect(days['2026-11-16']).toBe(180)
    expect(days['2026-11-20']).toBe(30)
    expect((response.body as { totalMinutes: number }).totalMinutes).toBe(210)
  })

  it("shows employees only their own, and managers anyone's", () => {
    const { handle } = setup()
    expect(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W47', userId: 'tom' }).status).toBe(404)
    expect(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W47', userId: 'max' }).status).toBe(200)
  })

  it('refuses a week it can’t read', () => {
    const { handle } = setup()
    expect(handle({ method: 'GET', url: '/api/timesheets/tom?week=47', userId: 'tom' }).status).toBe(400)
  })

  // The bug report: Reni, in Sofia, started at 00:15 on Wednesday 18 November
  it('counts an entry on the day it starts where the employee lives', () => {
    const { store, handle } = setup()
    store.addEntry({ userId: 'reni', startedAt: '2026-11-17T22:15:00Z', minutes: 90, note: 'Night shift handover' })
    const days = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W47', userId: 'reni' }).body)
    expect(days['2026-11-18']).toBe(90)
    expect(days['2026-11-17']).toBe(0)
  })

  // The bug report: Monday 16 Nov 00:30-02:30 in Sofia (UTC+2) is Sunday 22:30Z
  it("puts Reni's Monday-morning entry on Monday, not the Sunday of the week before", () => {
    const { store, handle } = setup()
    store.addEntry({ userId: 'reni', startedAt: '2026-11-15T22:30:00Z', minutes: 120, note: 'Early start' })
    const w47 = handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W47', userId: 'reni' }).body
    expect(dayMinutes(w47)['2026-11-16']).toBe(120)
    expect((w47 as { totalMinutes: number }).totalMinutes).toBe(120)
    const w46 = handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W46', userId: 'reni' }).body
    expect(dayMinutes(w46)['2026-11-15']).toBe(0)
    expect((w46 as { totalMinutes: number }).totalMinutes).toBe(0)
  })

  it('shows a manager in another time zone the same days as the employee sees', () => {
    const { store, handle } = setup()
    store.addEntry({ userId: 'reni', startedAt: '2026-11-15T22:30:00Z', minutes: 120, note: 'Early start' })
    store.addEntry({ userId: 'reni', startedAt: '2026-11-17T22:15:00Z', minutes: 90, note: 'Handover' })
    const url = '/api/timesheets/reni?week=2026-W47'
    const own = handle({ method: 'GET', url, userId: 'reni' }).body
    const managers = handle({ method: 'GET', url, userId: 'max' }).body
    expect(dayMinutes(managers)).toEqual(dayMinutes(own))
    expect(dayMinutes(managers)['2026-11-16']).toBe(120)
    expect(dayMinutes(managers)['2026-11-18']).toBe(90)
  })

  it('counts a day ahead of UTC (Sydney) and a day behind it (Los Angeles)', () => {
    const { store, handle } = setup()
    store.addUser({ id: 'sam', name: 'Sam', role: 'employee', timeZone: 'Australia/Sydney' })
    store.addUser({ id: 'lou', name: 'Lou', role: 'employee', timeZone: 'America/Los_Angeles' })
    // Tue 17 Nov 08:00 in Sydney (UTC+11) is Mon 21:00Z
    store.addEntry({ userId: 'sam', startedAt: '2026-11-16T21:00:00Z', minutes: 60, note: 'Morning' })
    // Mon 16 Nov 18:00 in Los Angeles (UTC-8) is Tue 02:00Z
    store.addEntry({ userId: 'lou', startedAt: '2026-11-17T02:00:00Z', minutes: 45, note: 'Evening' })
    const sam = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/sam?week=2026-W47', userId: 'sam' }).body)
    const lou = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/lou?week=2026-W47', userId: 'lou' }).body)
    expect(sam['2026-11-17']).toBe(60)
    expect(sam['2026-11-16']).toBe(0)
    expect(lou['2026-11-16']).toBe(45)
    expect(lou['2026-11-17']).toBe(0)
  })

  it('keeps week edges in the employee’s zone: Sunday night in Sofia stays in its own week', () => {
    const { store, handle } = setup()
    // Sun 22 Nov 23:30 in Sofia is 21:30Z, still Sunday; Mon 23 Nov 00:10 in Sofia is Sun 22:10Z
    store.addEntry({ userId: 'reni', startedAt: '2026-11-22T21:30:00Z', minutes: 30, note: 'Late' })
    store.addEntry({ userId: 'reni', startedAt: '2026-11-22T22:10:00Z', minutes: 20, note: 'Next week' })
    const w47 = handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W47', userId: 'reni' }).body
    const w48 = handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W48', userId: 'reni' }).body
    expect(dayMinutes(w47)['2026-11-22']).toBe(30)
    expect((w47 as { totalMinutes: number }).totalMinutes).toBe(30)
    expect(dayMinutes(w48)['2026-11-23']).toBe(20)
  })

  it('follows daylight saving time: Sofia is UTC+3 in summer', () => {
    const { store, handle } = setup()
    // Mon 13 Jul 2026 00:30 in Sofia (UTC+3) is Sun 21:30Z
    store.addEntry({ userId: 'reni', startedAt: '2026-07-12T21:30:00Z', minutes: 60, note: 'Summer' })
    const days = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W29', userId: 'reni' }).body)
    expect(days['2026-07-13']).toBe(60)
    const before = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W28', userId: 'reni' }).body)
    expect(before['2026-07-12']).toBe(0)
  })

  // Wednesday 18 Nov 00:15 in Sofia, seen by Max in New York
  it("shows a manager in New York Reni's Wednesday 00:15 start on Wednesday", () => {
    const { store, handle } = setup()
    store.addEntry({ userId: 'reni', startedAt: '2026-11-17T22:15:00Z', minutes: 90, note: 'Night shift handover' })
    const body = handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W47', userId: 'max' }).body
    expect(dayMinutes(body)['2026-11-18']).toBe(90)
    expect(dayMinutes(body)['2026-11-17']).toBe(0)
  })

  // A whole week of early starts in Sofia (UTC+2 in November), seen by Reni and by Max
  it("puts each of Reni's early starts on its own day for a whole week, for her and for Max", () => {
    const { store, handle } = setup()
    const starts = ['15T22:30', '16T22:15', '17T22:15', '18T22:15', '19T22:15', '20T22:15', '21T22:15']
    starts.forEach((start, i) =>
      store.addEntry({ userId: 'reni', startedAt: `2026-11-${start}:00Z`, minutes: 60 + i, note: `Day ${i + 1}` })
    )
    const expected = {
      '2026-11-16': 60,
      '2026-11-17': 61,
      '2026-11-18': 62,
      '2026-11-19': 63,
      '2026-11-20': 64,
      '2026-11-21': 65,
      '2026-11-22': 66
    }
    for (const userId of ['reni', 'max']) {
      const body = handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W47', userId }).body
      expect(dayMinutes(body)).toEqual(expected)
      expect((body as { totalMinutes: number }).totalMinutes).toBe(441)
    }
  })

  // A whole week of mornings in Sydney (UTC+11 in November)
  it("puts each of Sam's Sydney mornings on its own day for a whole week", () => {
    const { store, handle } = setup()
    store.addUser({ id: 'sam', name: 'Sam', role: 'employee', timeZone: 'Australia/Sydney' })
    // 08:00 Sydney Mon 16 .. Sun 22 Nov is 21:00Z the day before
    ;['15', '16', '17', '18', '19', '20', '21'].forEach((day, i) =>
      store.addEntry({ userId: 'sam', startedAt: `2026-11-${day}T21:00:00Z`, minutes: 30 + i, note: `Day ${i + 1}` })
    )
    for (const userId of ['sam', 'max']) {
      const body = handle({ method: 'GET', url: '/api/timesheets/sam?week=2026-W47', userId }).body
      expect(dayMinutes(body)).toEqual({
        '2026-11-16': 30,
        '2026-11-17': 31,
        '2026-11-18': 32,
        '2026-11-19': 33,
        '2026-11-20': 34,
        '2026-11-21': 35,
        '2026-11-22': 36
      })
    }
  })

  // The report: 2 hours from 00:30 to 02:30. An entry stores its start and length, so the end
  // follows from them.
  it('keeps the start time and length of the 00:30-02:30 entry', () => {
    const { store, handle } = setup()
    store.addEntry({ userId: 'reni', startedAt: '2026-11-15T22:30:00Z', minutes: 120, note: 'Early start' })
    const body = handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W47', userId: 'reni' }).body as {
      timeZone: string
      days: { date: string; entries: { startedAt: string; minutes: number }[] }[]
    }
    expect(body.timeZone).toBe('Europe/Sofia')
    expect(body.days[0]).toMatchObject({
      date: '2026-11-16',
      entries: [{ startedAt: '2026-11-15T22:30:00Z', minutes: 120 }]
    })
  })

  // The days the clocks change are 23 or 25 hours long: the day must still change at local midnight
  describe('on the days the clocks change', () => {
    const cases: [string, string, string, string][] = [
      // [zone, instant, expected local date, why]
      ['Europe/Sofia', '2026-03-28T21:59:00Z', '2026-03-28', '23:59 Sat, before spring forward (+2)'],
      ['Europe/Sofia', '2026-03-28T22:00:00Z', '2026-03-29', '00:00 Sun (+2)'],
      ['Europe/Sofia', '2026-03-29T20:59:00Z', '2026-03-29', '23:59 Sun, after spring forward (+3)'],
      ['Europe/Sofia', '2026-03-29T21:00:00Z', '2026-03-30', '00:00 Mon (+3)'],
      ['Europe/Sofia', '2026-10-24T21:00:00Z', '2026-10-25', '00:00 Sun (+3)'],
      ['Europe/Sofia', '2026-10-25T21:59:00Z', '2026-10-25', '23:59 Sun, after fall back (+2)'],
      ['Europe/Sofia', '2026-10-25T22:00:00Z', '2026-10-26', '00:00 Mon (+2)'],
      ['Australia/Sydney', '2026-10-03T13:59:00Z', '2026-10-03', '23:59 Sat (+10)'],
      ['Australia/Sydney', '2026-10-03T14:00:00Z', '2026-10-04', '00:00 Sun (+10)'],
      ['Australia/Sydney', '2026-10-04T12:59:00Z', '2026-10-04', '23:59 Sun, after spring forward (+11)'],
      ['Australia/Sydney', '2026-10-04T13:00:00Z', '2026-10-05', '00:00 Mon (+11)'],
      ['America/New_York', '2026-11-01T03:59:00Z', '2026-10-31', '23:59 Sat (-4)'],
      ['America/New_York', '2026-11-01T04:00:00Z', '2026-11-01', '00:00 Sun (-4)'],
      ['America/New_York', '2026-11-02T04:59:00Z', '2026-11-01', '23:59 Sun, after fall back (-5)'],
      ['America/New_York', '2026-11-02T05:00:00Z', '2026-11-02', '00:00 Mon (-5)']
    ]
    it.each(cases)('%s %s is %s (%s)', (zone, instant, date) => {
      expect(dayOf(instant, zone)).toBe(date)
    })

    it('adds up the Sunday the clocks go back in Sofia, a 25-hour day, as one day', () => {
      const { store, handle } = setup()
      store.addEntry({ userId: 'reni', startedAt: '2026-10-24T21:00:00Z', minutes: 10, note: 'First minute' })
      store.addEntry({ userId: 'reni', startedAt: '2026-10-25T21:59:00Z', minutes: 20, note: 'Last minute' })
      store.addEntry({ userId: 'reni', startedAt: '2026-10-25T22:00:00Z', minutes: 40, note: 'Monday' })
      const days = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W43', userId: 'reni' }).body)
      expect(days['2026-10-25']).toBe(30)
      const next = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W44', userId: 'reni' }).body)
      expect(next['2026-10-26']).toBe(40)
    })

    const week = (handle: ReturnType<typeof setup>['handle'], userId: string, viewer: string, w: string) =>
      handle({ method: 'GET', url: `/api/timesheets/${userId}?week=${w}`, userId: viewer }).body as {
        totalMinutes: number
      }

    it('adds up the Sunday the clocks go forward in Sofia, a 23-hour day, as one day', () => {
      const { store, handle } = setup()
      // Sun 29 Mar 2026: 00:00 local is 22:00Z the day before (+2); 23:59 local is 20:59Z (+3)
      store.addEntry({ userId: 'reni', startedAt: '2026-03-28T22:00:00Z', minutes: 10, note: 'First' })
      store.addEntry({ userId: 'reni', startedAt: '2026-03-29T20:59:00Z', minutes: 20, note: 'Last' })
      store.addEntry({ userId: 'reni', startedAt: '2026-03-29T21:00:00Z', minutes: 40, note: 'Monday' })
      const days = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W13', userId: 'max' }).body)
      expect(days['2026-03-29']).toBe(30)
      const next = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/reni?week=2026-W14', userId: 'max' }).body)
      expect(next['2026-03-30']).toBe(40)
    })

    it('adds up the Sunday the clocks go forward in Sydney, a 23-hour day, as one day', () => {
      const { store, handle } = setup()
      store.addUser({ id: 'sam', name: 'Sam', role: 'employee', timeZone: 'Australia/Sydney' })
      // Sun 4 Oct 2026: 00:00 local is 14:00Z the day before (+10); 23:59 local is 12:59Z (+11)
      store.addEntry({ userId: 'sam', startedAt: '2026-10-03T14:00:00Z', minutes: 10, note: 'First' })
      store.addEntry({ userId: 'sam', startedAt: '2026-10-04T12:59:00Z', minutes: 20, note: 'Last' })
      store.addEntry({ userId: 'sam', startedAt: '2026-10-04T13:00:00Z', minutes: 40, note: 'Monday' })
      const days = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/sam?week=2026-W40', userId: 'sam' }).body)
      expect(days['2026-10-04']).toBe(30)
      expect(week(handle, 'sam', 'sam', '2026-W40').totalMinutes).toBe(30)
      expect(dayMinutes(handle({ method: 'GET', url: '/api/timesheets/sam?week=2026-W41', userId: 'max' }).body)['2026-10-05']).toBe(40)
    })

    it('adds up the Sunday the clocks go back in Sydney, a 25-hour day, as one day', () => {
      const { store, handle } = setup()
      store.addUser({ id: 'sam', name: 'Sam', role: 'employee', timeZone: 'Australia/Sydney' })
      // Sun 5 Apr 2026: 00:00 local is 13:00Z the day before (+11); 23:59 local is 13:59Z (+10)
      store.addEntry({ userId: 'sam', startedAt: '2026-04-04T13:00:00Z', minutes: 10, note: 'First' })
      store.addEntry({ userId: 'sam', startedAt: '2026-04-05T13:59:00Z', minutes: 20, note: 'Last' })
      store.addEntry({ userId: 'sam', startedAt: '2026-04-05T14:00:00Z', minutes: 40, note: 'Monday' })
      const days = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/sam?week=2026-W14', userId: 'sam' }).body)
      expect(days['2026-04-05']).toBe(30)
      expect(dayMinutes(handle({ method: 'GET', url: '/api/timesheets/sam?week=2026-W15', userId: 'sam' }).body)['2026-04-06']).toBe(40)
    })
  })

  describe('an employee in New York', () => {
    function newYork() {
      const ctx = setup()
      ctx.store.addUser({ id: 'nina', name: 'Nina', role: 'employee', timeZone: 'America/New_York' })
      return ctx
    }

    it('sees her own week in New York days, behind UTC', () => {
      const { store, handle } = newYork()
      // Mon 16 Nov 2026 20:00 in New York (-5) is Tue 01:00Z; Fri 20 Nov 23:30 is Sat 04:30Z
      store.addEntry({ userId: 'nina', startedAt: '2026-11-17T01:00:00Z', minutes: 60, note: 'Evening' })
      store.addEntry({ userId: 'nina', startedAt: '2026-11-21T04:30:00Z', minutes: 30, note: 'Late' })
      const body = handle({ method: 'GET', url: '/api/timesheets/nina?week=2026-W47', userId: 'nina' }).body
      expect(dayMinutes(body)['2026-11-16']).toBe(60)
      expect(dayMinutes(body)['2026-11-17']).toBe(0)
      expect(dayMinutes(body)['2026-11-20']).toBe(30)
      expect(dayMinutes(body)['2026-11-21']).toBe(0)
      expect((body as { timeZone: string }).timeZone).toBe('America/New_York')
    })

    it('keeps Sunday night in its own week, not the UTC Monday', () => {
      const { store, handle } = newYork()
      // Sun 22 Nov 2026 21:00 in New York is Mon 23 Nov 02:00Z
      store.addEntry({ userId: 'nina', startedAt: '2026-11-23T02:00:00Z', minutes: 45, note: 'Sunday night' })
      const w47 = handle({ method: 'GET', url: '/api/timesheets/nina?week=2026-W47', userId: 'nina' }).body
      const w48 = handle({ method: 'GET', url: '/api/timesheets/nina?week=2026-W48', userId: 'nina' }).body
      expect(dayMinutes(w47)['2026-11-22']).toBe(45)
      expect((w48 as { totalMinutes: number }).totalMinutes).toBe(0)
    })

    it('adds up the Sunday the clocks go back, a 25-hour day, as one day', () => {
      const { store, handle } = newYork()
      // Sun 1 Nov 2026: 00:00 local is 04:00Z (-4); 23:59 local is Mon 04:59Z (-5)
      store.addEntry({ userId: 'nina', startedAt: '2026-11-01T04:00:00Z', minutes: 10, note: 'First' })
      store.addEntry({ userId: 'nina', startedAt: '2026-11-02T04:59:00Z', minutes: 20, note: 'Last' })
      store.addEntry({ userId: 'nina', startedAt: '2026-11-02T05:00:00Z', minutes: 40, note: 'Monday' })
      const days = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/nina?week=2026-W44', userId: 'nina' }).body)
      expect(days['2026-11-01']).toBe(30)
      expect(dayMinutes(handle({ method: 'GET', url: '/api/timesheets/nina?week=2026-W45', userId: 'nina' }).body)['2026-11-02']).toBe(40)
    })

    it('adds up the Sunday the clocks go forward, a 23-hour day, as one day', () => {
      const { store, handle } = newYork()
      // Sun 8 Mar 2026: 00:00 local is 05:00Z (-5); 23:59 local is Mon 03:59Z (-4)
      store.addEntry({ userId: 'nina', startedAt: '2026-03-08T05:00:00Z', minutes: 10, note: 'First' })
      store.addEntry({ userId: 'nina', startedAt: '2026-03-09T03:59:00Z', minutes: 20, note: 'Last' })
      store.addEntry({ userId: 'nina', startedAt: '2026-03-09T04:00:00Z', minutes: 40, note: 'Monday' })
      const days = dayMinutes(handle({ method: 'GET', url: '/api/timesheets/nina?week=2026-W10', userId: 'max' }).body)
      expect(days['2026-03-08']).toBe(30)
      expect(dayMinutes(handle({ method: 'GET', url: '/api/timesheets/nina?week=2026-W11', userId: 'max' }).body)['2026-03-09']).toBe(40)
    })
  })
})
