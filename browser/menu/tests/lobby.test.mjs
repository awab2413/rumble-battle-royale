import assert from 'node:assert/strict'
import test from 'node:test'
import { Lobby, computerSeats } from '../lobby.mjs'
import { loadoutIssue } from '../../battle/loadout.mjs'
import { validateTeams } from '../../battle/teams.mjs'

function fixture() {
  const ids = [25, 6, 9, 133, 448, 3, 52, 445, 392, 39, 94, 395,
    ...Array.from({ length: 33 }, (_, i) => 100 + i)]
  const moves = [19, 24, 33, 34, 210, 405, 406, 457, 469, 470, 507, 508,
    517, 518, 519, 520, 521, 522, 523, 526, 527, 542]
  const fighters = ids.map((species, i) => ({
    species, form: 0, name: i ? 'Toy ' + species : 'PiKáCHU', types: [i % 2 ? 'Fire' : 'Electric'],
    moves: [...moves], first: 19, second: 24,
  }))
  fighters.push({ ...fighters[0], form: 1, name: 'Alternate', moves: [19, 24, 70] })
  const collection = { fighters, moves: [...moves, 70].map(id => ({ id, power: id < 407 ? 64 : 0 })) }
  const events = []
  let time = 1000
  const room = new Lobby({
    collection, onInvite: () => events.push('invite'), onStart: match => events.push(match),
    rng: () => .26, now: () => time,
  })
  const [host, guest] = room.seats
  const step = ticks => { time += ticks; room.seats.forEach(s => s.tick(time)) }
  const tap = (seat, key) => { seat.pad(key); seat.pad(0) }
  room.engineReady = true
  return { room, host, guest, events, step, tap, collection }
}

test('the title, rules, and party are navigable using a controller only', () => {
  const { room, host, tap, events } = fixture()
  assert.equal(host.screen, 'title')
  tap(host, 2); tap(host, 256)
  assert.deepEqual(events, ['invite'])
  tap(host, 2); tap(host, 256)
  assert.equal(room.survival, true)
  assert.equal(host.screen, 'rules')
  tap(host, 8); tap(host, 1); tap(host, 8); tap(host, 1); tap(host, 8)
  assert.deepEqual([room.lives, room.rivals, room.rank.rank], [2, 19, 'S'])
  tap(host, 16)
  assert.equal(host.screen, 'team')
  tap(host, 4); tap(host, 1); tap(host, 256)
  assert.equal(host.screen, 'moves')
  assert.equal(host.moveKey, 'first')
  assert.equal(host.slot, 1)
  tap(host, 512); tap(host, 16)
  assert.equal(events[1].parties[0].length, 2)
  assert.equal(events[1].cpuMask, 0)
  assert.equal(events[1].rivals, 19)
  room.returnToTeams('', true)
  assert.equal(host.focus, 'start')
  assert.equal(room.round, 1)
  tap(host, 512); tap(host, 512)
  assert.equal(host.screen, 'title')
})

test('guests can search by name or number, turn pages and swap a teammate by picking it again', () => {
  const { host, guest, room, tap, collection, step } = fixture()
  room.setGuests(2)
  tap(guest, 256)
  assert.equal(guest.screen, 'picker')
  guest.filter('pikaCHu')
  assert.deepEqual(guest.filtered, [collection.fighters[0]])
  guest.filter('025')
  assert.deepEqual(guest.filtered.map(f => f.form), [0, 1])
  guest.filter('missing')
  tap(guest, 2048); tap(guest, 256)
  assert.equal(guest.screen, 'picker')
  guest.filter('')
  tap(guest, 2048)
  assert.equal(guest.page, 1)
  tap(guest, 1024)
  assert.equal(guest.page, 0)
  guest.pad(4)
  step(310)
  assert.equal(guest.index, 1)
  step(35)
  assert.equal(guest.index, 2)
  guest.pad(0)
  guest.filter('alternate')
  tap(guest, 256)
  assert.equal(guest.toy.fighter.form, 1)
  guest.toy.first = 70
  tap(guest, 4); tap(guest, 256)
  guest.filter('alternate')
  tap(guest, 256)
  assert.deepEqual(guest.team.map(t => t.fighter.species), [448, 25, 3])
  assert.equal(guest.team[1].first, 70)
  assert.equal(host.team[0].fighter.form, 0)
  assert.equal(host.screen, 'title')
  tap(guest, 512)
  assert.equal(guest.screen, 'team')
})

test('a reused seat edits a visible slot and keeps only a committed party', () => {
  const { room, guest, host, tap } = fixture()
  room.setGuests(2)
  guest.setToy(host.toy.fighter)
  tap(guest, 4); tap(guest, 4)
  assert.equal(guest.slot, 2)
  room.setGuests(0)
  room.change('lives', 1)
  room.setGuests(2)
  assert.equal(room.lives, 1)
  assert.equal(guest.slot, 0)
  assert.equal(guest.toy.fighter.species, 133)
  tap(guest, 256)
  guest.filter('025')
  tap(guest, 256); tap(guest, 16)
  room.start()
  assert.equal(room.match.parties[1][0].species, 25)
  room.setGuests(0)
  room.setGuests(2)
  room.returnToTeams('', true)
  assert.equal(guest.toy.fighter.species, 25)
  assert.equal(guest.ready, false)
})

test('a controller can reach, change and leave the type filter', () => {
  const { host, tap, room } = fixture()
  host.openPicker()
  tap(host, 2)
  assert.equal(host.focus, 'type')
  tap(host, 4)
  assert.equal(room.types[host.type], 'Electric')
  assert.ok(host.filtered.every(f => f.types.includes('Electric')))
  tap(host, 1)
  assert.equal(host.focus, 'entry')
  assert.equal(host.index, 0)
  tap(host, 2)
  tap(host, 8)
  assert.equal(host.type, 0)
  assert.equal(host.filtered.length, room.fighters.length)
})

test('one or two distinct moves, reset, switch buttons, ready and re-edit', () => {
  const { guest, room, tap } = fixture()
  room.setGuests(2)
  guest.openMoves('first')
  assert.ok(!guest.choices.includes(0))
  assert.ok(!guest.choices.some(id => id >= 517))
  guest.setMove(24)
  assert.deepEqual([guest.toy.first, guest.toy.second], [24, 19])
  guest.openMoves('second')
  assert.equal(guest.choices[0], 0)
  guest.setMove(0)
  assert.deepEqual([guest.toy.first, guest.toy.second], [24, 0])
  guest.openMoves('second')
  guest.setMove(24)
  assert.ok(guest.note)
  assert.equal(guest.screen, 'moves')
  guest.setMove(33)
  tap(guest, 16)
  assert.equal(guest.ready, true)
  guest.activate('defaults')
  assert.deepEqual([guest.ready, guest.toy.first, guest.toy.second], [false, 19, 24])
  tap(guest, 16)
  guest.openPicker()
  assert.equal(guest.ready, false)
})

test('rule edits cancel readiness and moving between team sizes keeps unique reserves', () => {
  const { room, host, guest, events, tap } = fixture()
  host.show('team')
  room.setGuests(2)
  tap(guest, 4); tap(guest, 4); tap(guest, 16)
  assert.equal(guest.ready, true)
  room.change('lives', 1)
  assert.equal(guest.ready, false)
  assert.equal(guest.slot, 0)
  tap(guest, 128)
  assert.equal(new Set(guest.team.map(t => t.fighter.species)).size, 3)
  room.change('lives', -1)
  tap(host, 16)
  assert.match(host.note, /P2/)
  assert.equal(events.length, 0)
  tap(guest, 16); tap(host, 16); tap(host, 16)
  assert.equal(events.length, 1)
  assert.equal(events[0].parties[1].length, 3)
  room.returnToTeams('', true)
  assert.equal(guest.ready, false)
  assert.equal(room.pending, guest)
  room.setGuests(0)
  assert.equal(room.pending, undefined)
  assert.equal(room.cpus, 1)
})

test('every human and CPU combination validates in the native party layout', () => {
  for (let mask = 0; mask < 16; mask += 2) {
    for (let lives = 1; lives <= 3; lives++) {
      for (let n = 0; n <= 4 - mask.toString(2).split('1').length; n++) {
        const { room, events, collection } = fixture()
        room.setGuests(mask)
        room.lives = lives
        room.cpus = n
        for (const s of room.humans) s.ready = true
        room.start()
        if (!mask && !n) { assert.equal(events.length, 0); continue }
        const match = events[0]
        assert.equal(match.cpuMask & mask, 0)
        assert.equal(match.cpuMask, computerSeats(mask, n))
        const { playing, entries } = validateTeams(match, mask, collection)
        assert.equal(playing, 1 | mask | match.cpuMask)
        assert.equal(entries.filter(Boolean).length, lives * (room.humans.length + n))
        assert.deepEqual(entries.filter(Boolean), match.parties.flat())
      }
    }
  }
})

test('mirrors across teams are allowed, but duplicates within a party and stale rooms are refused', () => {
  const { room, guest, host, collection } = fixture()
  room.setGuests(2)
  guest.setToy(host.toy.fighter)
  guest.ready = true
  room.start()
  const m = room.match
  const valid = (match = m, mask = 2) => validateTeams(match, mask, collection)
  assert.equal(valid().playing, 3)
  assert.throws(() => valid(m, 6), /players changed/)
  assert.throws(() => valid({ ...m, lives: 4 }), /rules/)
  assert.throws(() => valid({ ...m, rivals: 900 }), /rules/)
  assert.throws(() => valid({ ...m, cpuMask: 2 }), /rules/)
  assert.throws(() => valid({ ...m, map: 10 }), /rules/)
  const toy = m.parties[1][0]
  toy.first = 70
  assert.throws(() => valid(), /cannot use/)
  toy.form = 1
  valid()
  toy.species = m.parties[1][1].species
  assert.throws(() => valid(), /different/)
})

test('a guest cannot ready an all-status loadout and the game worker enforces the same limit', () => {
  const { room, guest, tap, collection } = fixture()
  room.setGuests(2)
  guest.openMoves('first'); guest.setMove(457)
  guest.openMoves('second'); guest.setMove(0)
  tap(guest, 16)
  assert.equal(guest.ready, false)
  assert.match(guest.note, /attack/)
  guest.openMoves('second'); guest.setMove(19)
  tap(guest, 16)
  assert.equal(guest.ready, true)
  room.start()
  const toy = room.match.parties[1][0]
  for (const second of [0, 210, 519, 520, 521, 522, 523, 542]) {
    toy.second = second
    assert.ok(loadoutIssue(toy, room.moves))
    assert.throws(() => validateTeams(room.match, 2, collection), /attack|one-hit/i)
  }
  toy.first = 19
  assert.throws(() => validateTeams(room.match, 2, collection), /one-hit/i)
  for (const id of [517, 518]) {
    toy.second = id
    assert.throws(() => validateTeams(room.match, 2, collection), /guard/i)
  }
})

test('no final-life win from Explosion or Selfdestruct in either slot', () => {
  for (const survival of [false, true]) {
    const { room, guest, collection } = fixture()
    room.survival = survival
    room.setGuests(2)
    for (const slot of ['first', 'second']) {
      guest.openMoves(slot)
      for (const id of [405, 406]) {
        assert.ok(!guest.choices.includes(id))
        guest.setMove(id)
        assert.match(guest.note, /self-KO/i)
      }
    }
    guest.setMove(24)
    guest.ready = true
    room.start()
    const toy = room.match.parties[1][0]
    for (const slot of ['first', 'second']) {
      const safe = toy[slot]
      for (const id of [405, 406]) {
        toy[slot] = id
        assert.throws(() => validateTeams(room.match, 2, collection), /self-KO/i)
      }
      toy[slot] = safe
    }
  }
})

test('both free-for-all modes omit ally-only actions while keeping self buffs', () => {
  for (const survival of [false, true]) {
    const { room, guest, collection } = fixture()
    room.survival = survival
    room.setGuests(2)
    for (const slot of ['first', 'second']) {
      guest.openMoves(slot)
      const previous = guest.toy[slot]
      for (const id of [469, 470, 526, 527]) {
        assert.ok(!guest.choices.includes(id))
        guest.setMove(id)
        assert.match(guest.note, /ally/)
        assert.equal(guest.toy[slot], previous)
      }
      assert.ok(guest.choices.includes(507) && guest.choices.includes(508))
    }
    guest.setMove(507)
    guest.ready = true
    room.start()
    assert.doesNotThrow(() => validateTeams(room.match, 2, collection))
    const toy = room.match.parties[1][0]
    for (const id of [469, 470, 526, 527]) {
      for (const [first, second] of [[19, id], [id, 19]]) {
        Object.assign(toy, { first, second })
        assert.throws(() => validateTeams(room.match, 2, collection), /ally/)
      }
    }
  }
})

test('a new game is blocked until the native checkpoint exists', () => {
  const { room, host, events } = fixture()
  room.engineReady = false
  room.start()
  assert.match(host.note, /loading/)
  assert.equal(events.length, 0)
  room.engineReady = true
  room.start()
  assert.equal(events.length, 1)
})

test('co-op is a separate title choice with ranked stages, selectable bosses and human teams only', () => {
  const { room, host, guest, tap, collection } = fixture()
  room.setGuests(2)
  guest.ready = true
  tap(host, 1); tap(host, 256)
  assert.equal(room.mode, 'Co-op Survival')
  assert.equal(guest.ready, false)
  assert.equal(room.cpuMask, 0)
  tap(host, 1)
  for (const name of ['Dialga', 'Palkia', 'Giratina', 'Mewtwo']) {
    guest.ready = true
    tap(host, 4)
    assert.equal(room.boss.name, name)
    assert.equal(guest.ready, false)
  }
  tap(host, 8); tap(host, 1); tap(host, 4)
  assert.equal(room.rank.rank, 'B')
  tap(host, 16)
  guest.ready = true
  room.start()
  const m = room.match
  const valid = changes => validateTeams({ ...m, ...changes }, 2, collection)
  assert.equal(m.coop, true)
  assert.equal(m.boss, 487)
  assert.equal(m.rivals, 6)
  assert.equal(valid({}).playing, 3)
  for (const bad of [{ boss: 25 }, { boss: undefined }, { coop: 1 }, { coop: false },
    { rivals: 8 }, { cpuMask: 8 }]) assert.throws(() => valid(bad), /rules/)
  room.returnToTeams('', true)
  tap(host, 512); tap(host, 512)
  assert.equal(host.focus, 'coop')
  tap(host, 2); tap(host, 256)
  guest.ready = true
  room.start()
  assert.equal(room.mode, 'Battle Royale')
  assert.equal(room.match.rivals, 0)
  assert.equal(room.match.boss, undefined)
})

test('solo co-op and nonadjacent guests scale from actual human seats', () => {
  for (const [mask, count] of [[0, 4], [8, 6], [10, 8], [14, 10]]) {
    const { room, host, tap, collection } = fixture()
    room.setGuests(mask)
    tap(host, 1); tap(host, 256)
    for (const seat of room.humans) seat.ready = true
    room.start()
    assert.equal(room.match.rivals, count)
    assert.equal(validateTeams(room.match, mask, collection).playing, mask | 1)
  }
})
