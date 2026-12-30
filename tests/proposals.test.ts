import { afterEach, describe, expect, it } from 'vitest'
import type { ProposalInput } from '@shared/types'
import { AppCore } from '../src/main/core'
import { ADMIN_PASSWORD, MEMBER_PASSWORD, call, closeCore, createTestCore, registerMember, setupAdmin, type TestCore } from './helpers'

const cores: TestCore[] = []
async function fresh(): Promise<TestCore> {
  const test = await createTestCore()
  cores.push(test)
  await setupAdmin(test.core)
  return test
}

afterEach(async () => {
  while (cores.length > 0) {
    const test = cores.pop()
    if (test) await closeCore(test)
  }
})

function proposalInput(overrides: Partial<ProposalInput> = {}): ProposalInput {
  return {
    name: 'Beerenbande Creative',
    gameId: 'minecraft',
    host: 'Play.Example.COM',
    port: 25565,
    queryPort: 25565,
    description: 'Ein ruhiger Creative-Server für alle.',
    gameMode: 'Creative',
    ...overrides
  }
}

describe('Server-Vorschläge und Abstimmung', () => {
  it('erlaubt allen angemeldeten Mitgliedern Vorschläge und genau eine Stimme pro Vorschlag', async () => {
    const { core, events } = await fresh()
    const member = await registerMember(core)
    await registerMember(core, 'member2-client', 'mitglied2')

    await expect(call(core, 'anon-client', 'proposals.list')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    await expect(call(core, 'anon-client', 'proposals.create', proposalInput())).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    await expect(call(core, 'anon-client', 'proposals.vote', { id: 1, vote: true })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })

    const created = await call(core, 'member-client', 'proposals.create', proposalInput({ name: '  Beerenbande Creative  ' }))
    expect(created).toMatchObject({
      name: 'Beerenbande Creative',
      gameId: 'minecraft',
      host: 'play.example.com',
      port: 25565,
      queryPort: 25565,
      gameMode: 'Creative',
      status: 'open',
      authorId: member.id,
      authorName: 'Mitglied Beere',
      authorUsername: 'mitglied',
      voteCount: 0,
      hasVoted: false,
      acceptedServerId: null
    })
    expect(events.at(-1)).toEqual({ event: 'proposals:changed', payload: { id: created.id, action: 'created' } })

    const firstVote = await call(core, 'member2-client', 'proposals.vote', { id: created.id, vote: true })
    expect(firstVote.voteCount).toBe(1)
    expect(firstVote.hasVoted).toBe(true)
    expect(events.at(-1)).toEqual({ event: 'proposals:changed', payload: { id: created.id, action: 'voted' } })

    // Eine doppelte Stimme zählt nicht doppelt.
    const repeated = await call(core, 'member2-client', 'proposals.vote', { id: created.id, vote: true })
    expect(repeated.voteCount).toBe(1)

    // Auch Autor und Admin haben je eine Stimme.
    await call(core, 'member-client', 'proposals.vote', { id: created.id, vote: true })
    const adminVote = await call(core, 'admin-client', 'proposals.vote', { id: created.id, vote: true })
    expect(adminVote.voteCount).toBe(3)
    expect(adminVote.hasVoted).toBe(true)

    const memberView = await call(core, 'member-client', 'proposals.list')
    expect(memberView[0]).toMatchObject({ id: created.id, voteCount: 3, hasVoted: true })

    const withdrawn = await call(core, 'member2-client', 'proposals.vote', { id: created.id, vote: false })
    expect(withdrawn.voteCount).toBe(2)
    expect(withdrawn.hasVoted).toBe(false)
    expect((await call(core, 'member2-client', 'proposals.list'))[0]?.hasVoted).toBe(false)
    expect((await call(core, 'admin-client', 'proposals.list'))[0]).toMatchObject({ voteCount: 2, hasVoted: true })
  })

  it('validiert Eingaben, verhindert doppelte Adressen und behält Vorschläge samt Stimmen über einen Neustart', async () => {
    const test = await fresh()
    const { core, db, platform } = test
    await registerMember(core)
    await registerMember(core, 'member2-client', 'mitglied2')

    await expect(call(core, 'member-client', 'proposals.create', proposalInput({ name: 'A' }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(
      call(core, 'member-client', 'proposals.create', proposalInput({ host: 'https://evil.example' }))
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'member-client', 'proposals.create', proposalInput({ host: 'böser host' }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member-client', 'proposals.create', proposalInput({ port: 70000 }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member-client', 'proposals.create', proposalInput({ queryPort: 0 }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(
      call(core, 'member-client', 'proposals.create', { ...proposalInput({ port: 25600, queryPort: 25600 }), extra: 'unerlaubt' } as never)
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    const first = await call(
      core,
      'member-client',
      'proposals.create',
      proposalInput({ name: 'Erster Vorschlag', host: '127.0.0.1', port: 25601, queryPort: 25601 })
    )
    const second = await call(
      core,
      'member-client',
      'proposals.create',
      proposalInput({ name: 'Zweiter Vorschlag', host: '127.0.0.1', port: 25602, queryPort: 25602 })
    )
    const third = await call(
      core,
      'admin-client',
      'proposals.create',
      proposalInput({ name: 'Dritter Vorschlag', host: '127.0.0.1', port: 25603, queryPort: 25603 })
    )

    await expect(
      call(core, 'member2-client', 'proposals.create', proposalInput({ name: 'Doppelt', host: '127.0.0.1', port: 25601, queryPort: 25601 }))
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(call(core, 'member2-client', 'proposals.vote', { id: first.id, vote: 'ja' } as never)).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member2-client', 'proposals.vote', { id: first.id, vote: true, extra: 1 } as never)).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member2-client', 'proposals.vote', { id: 99999, vote: true })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })

    await call(core, 'admin-client', 'proposals.vote', { id: first.id, vote: true })
    await call(core, 'member2-client', 'proposals.vote', { id: first.id, vote: true })
    await call(core, 'admin-client', 'proposals.vote', { id: second.id, vote: true })

    // Ein bereits eingetragener Server kann nicht zusätzlich vorgeschlagen werden.
    await call(core, 'admin-client', 'servers.create', {
      name: 'Bestehend',
      gameId: 'minecraft',
      host: '127.0.0.1',
      port: 25604,
      queryPort: 25604,
      description: '',
      gameMode: '',
      enabled: true
    })
    await expect(
      call(core, 'member-client', 'proposals.create', proposalInput({ name: 'Schon da', host: '127.0.0.1', port: 25604, queryPort: 25604 }))
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    // Neustart: neuer AppCore auf derselben Datenbank.
    test.core.dispose()
    const restarted = new AppCore({ db, platform, appVersion: '1.0.0-test' })
    test.core = restarted
    await call(restarted, 'admin-client', 'auth.login', { username: 'admin', password: ADMIN_PASSWORD })
    await call(restarted, 'member-client', 'auth.login', { username: 'mitglied', password: MEMBER_PASSWORD })

    const list = await call(restarted, 'member-client', 'proposals.list')
    expect(list.map((proposal) => proposal.name)).toEqual(['Erster Vorschlag', 'Zweiter Vorschlag', 'Dritter Vorschlag'])
    expect(list.map((proposal) => proposal.voteCount)).toEqual([2, 1, 0])
    // „mitglied“ hat nicht abgestimmt, der Admin schon.
    expect(list[0]).toMatchObject({ id: first.id, hasVoted: false })
    expect(list[1]).toMatchObject({ id: second.id, hasVoted: false })

    const adminList = await call(restarted, 'admin-client', 'proposals.list')
    expect(adminList[2]).toMatchObject({ id: third.id, authorName: 'Admin Beere', hasVoted: false })
    expect(adminList[0]).toMatchObject({ id: first.id, hasVoted: true })
    expect(adminList[1]).toMatchObject({ id: second.id, hasVoted: true })
  })

  it('nimmt Vorschläge nur durch Administratoren als echte Server auf', async () => {
    const { core, events, platform } = await fresh()
    await registerMember(core)
    const proposal = await call(
      core,
      'member-client',
      'proposals.create',
      proposalInput({ host: '127.0.0.1', port: 25611, queryPort: 25611 })
    )
    await call(core, 'member-client', 'proposals.vote', { id: proposal.id, vote: true })

    await expect(call(core, 'member-client', 'proposals.accept', { id: proposal.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'anon-client', 'proposals.accept', { id: proposal.id })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    expect(events.some((entry) => entry.event === 'proposals:changed' && (entry.payload as { action?: string }).action === 'accepted')).toBe(
      false
    )

    const result = await call(core, 'admin-client', 'proposals.accept', { id: proposal.id })
    expect(result.server).toMatchObject({
      name: 'Beerenbande Creative',
      gameId: 'minecraft',
      host: '127.0.0.1',
      port: 25611,
      queryPort: 25611,
      description: 'Ein ruhiger Creative-Server für alle.',
      gameMode: 'Creative',
      enabled: true
    })
    expect(result.proposal).toMatchObject({
      id: proposal.id,
      status: 'accepted',
      acceptedServerId: result.server.id,
      acceptedByName: 'Admin Beere',
      voteCount: 1
    })
    expect(result.proposal.acceptedAt).toBeTruthy()
    expect(events.at(-1)).toEqual({ event: 'proposals:changed', payload: { id: proposal.id, action: 'accepted' } })

    const servers = await call(core, 'member-client', 'servers.list')
    expect(servers.some((server) => server.id === result.server.id && server.name === 'Beerenbande Creative')).toBe(true)

    // Nach der Aufnahme sind Abstimmung und erneute Aufnahme gesperrt.
    await expect(call(core, 'member-client', 'proposals.vote', { id: proposal.id, vote: true })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    await expect(call(core, 'admin-client', 'proposals.accept', { id: proposal.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(events.at(-1)).toEqual({ event: 'proposals:changed', payload: { id: proposal.id, action: 'accepted' } })

    // Adresse existiert inzwischen als Server: Aufnahme wird abgelehnt, der Vorschlag bleibt offen.
    const second = await call(
      core,
      'member-client',
      'proposals.create',
      proposalInput({ name: 'Zweiter Vorschlag', host: '127.0.0.1', port: 25612, queryPort: 25612 })
    )
    await call(core, 'admin-client', 'servers.create', {
      name: 'Schon da',
      gameId: 'minecraft',
      host: '127.0.0.1',
      port: 25612,
      queryPort: 25612,
      description: '',
      gameMode: '',
      enabled: true
    })
    await expect(call(core, 'admin-client', 'proposals.accept', { id: second.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await call(core, 'admin-client', 'proposals.list')).find((entry) => entry.id === second.id)?.status).toBe('open')
    expect((await call(core, 'admin-client', 'servers.list')).filter((server) => server.port === 25612)).toHaveLength(1)
    await expect(call(core, 'admin-client', 'proposals.accept', { id: 99999 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(platform.calls).toEqual([])
  })

  it('löscht eigene offene Vorschläge oder als Admin jeden Vorschlag', async () => {
    const { core, events } = await fresh()
    await registerMember(core)
    await registerMember(core, 'member2-client', 'mitglied2')

    const own = await call(
      core,
      'member-client',
      'proposals.create',
      proposalInput({ host: '127.0.0.1', port: 25621, queryPort: 25621 })
    )
    await call(core, 'member-client', 'proposals.vote', { id: own.id, vote: true })
    await call(core, 'member2-client', 'proposals.vote', { id: own.id, vote: true })

    await expect(call(core, 'member2-client', 'proposals.delete', { id: own.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await call(core, 'member-client', 'proposals.delete', { id: own.id })
    expect(events.at(-1)).toEqual({ event: 'proposals:changed', payload: { id: own.id, action: 'deleted' } })
    expect((await call(core, 'member-client', 'proposals.list')).some((proposal) => proposal.id === own.id)).toBe(false)
    await expect(call(core, 'member-client', 'proposals.delete', { id: own.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // Mitglieder können angenommene Vorschläge nicht entfernen.
    const acceptedProposal = await call(
      core,
      'member-client',
      'proposals.create',
      proposalInput({ host: '127.0.0.1', port: 25622, queryPort: 25622 })
    )
    const accepted = await call(core, 'admin-client', 'proposals.accept', { id: acceptedProposal.id })
    await expect(call(core, 'member-client', 'proposals.delete', { id: acceptedProposal.id })).rejects.toMatchObject({
      code: 'CONFLICT'
    })

    // Admin entfernt den Vorschlag; der angelegte Server bleibt bestehen.
    await call(core, 'admin-client', 'proposals.delete', { id: acceptedProposal.id })
    expect((await call(core, 'admin-client', 'servers.list')).some((server) => server.id === accepted.server.id)).toBe(true)
    expect((await call(core, 'admin-client', 'proposals.list')).some((proposal) => proposal.id === acceptedProposal.id)).toBe(false)

    // Wird der Server später gelöscht, bleibt der Vorschlag aufgenommen, ohne Serververweis.
    const another = await call(
      core,
      'member-client',
      'proposals.create',
      proposalInput({ host: '127.0.0.1', port: 25623, queryPort: 25623 })
    )
    const acceptedAnother = await call(core, 'admin-client', 'proposals.accept', { id: another.id })
    await call(core, 'admin-client', 'servers.delete', { id: acceptedAnother.server.id })
    expect((await call(core, 'member-client', 'proposals.list')).find((proposal) => proposal.id === another.id)).toMatchObject({
      status: 'accepted',
      acceptedServerId: null
    })
    await call(core, 'admin-client', 'proposals.delete', { id: another.id })
    expect((await call(core, 'admin-client', 'proposals.list')).some((proposal) => proposal.id === another.id)).toBe(false)
  })
})
