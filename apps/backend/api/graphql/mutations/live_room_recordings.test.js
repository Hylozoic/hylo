/* eslint-disable no-unused-expressions */
/* global HyloProSubscription, bookshelf */
import factories from '../../../test/setup/factories'
import { setLiveCountSource, updateLiveRoomSettings } from './live_rooms'
import { deleteLiveRoomRecording, groupLiveRoomRecordings, liveRoomRecordingUrl, refreshLiveRoomRecordings, startLiveRoomRecording, stopLiveRoomRecording } from './live_room_recordings'
import { canUse } from '../../../lib/metering'

describe('live room recordings', () => {
  let steward, member, outsider, group, room

  const turnOn = recording => updateLiveRoomSettings({ userId: steward.id, groupId: group.id, settings: { recording } })
  const provider = (state = {}) => ({
    isConfigured: () => true,
    startRecording: async request => { state.started = request; return { id: `rec-${Date.now()}-${Math.random()}`, status: 'INVOKED' } },
    stopRecording: async request => { state.stopped = request; return { status: 'UPLOADING' } },
    getRecording: async () => state.remote || { status: 'RECORDING' },
    copyFile: async request => { state.copied = request },
    signUrl: async (key, options) => { state.signed = { key, options }; return 'https://storage.example/signed' },
    wait: true
  })
  const start = state => startLiveRoomRecording({ userId: steward.id, roomId: room.id }, provider(state))
  // Recording is a Pro Plus feature
  const setPlan = async (tier, features) => {
    await bookshelf.knex('hylo_pro_subscriptions').where('group_id', group.id).del()
    await HyloProSubscription.forge({ group_id: group.id, source: 'manual', status: 'active', tier, ...(features ? { features: JSON.stringify(features) } : {}) }).save()
  }

  before(async () => {
    steward = await factories.user({ name: 'Maria Steward' }).save()
    member = await factories.user().save()
    outsider = await factories.user().save()
    group = await factories.group().save()
    await steward.joinGroup(group, { assignAdministrator: true })
    await member.joinGroup(group)
    await setPlan('pro_plus')
    const [row] = await bookshelf.knex('live_rooms').insert({ group_id: group.id, name: 'Main Studio', mode: 'video', provider_meeting_id: 'meeting-rec-1' }).returning('id')
    room = { id: row.id || row }
  })

  // Saving settings lists the rooms, which must not ask the real provider who is in them
  after(() => setLiveCountSource(null))

  beforeEach(async () => {
    setLiveCountSource(async () => 0)
    await bookshelf.knex('live_room_recordings').where('group_id', group.id).del()
    await bookshelf.knex('usage_events').where('group_id', group.id).del()
    await bookshelf.knex('usage_totals').where('group_id', group.id).del()
    await bookshelf.knex('groups').where('id', group.id).update({ settings: JSON.stringify({}) })
  })

  it('is off until a steward turns recording on, and is for stewards to start', async () => {
    await expect(start()).to.be.rejectedWith(/Recording is turned off/)
    await turnOn(true)
    await expect(startLiveRoomRecording({ userId: member.id, roomId: room.id }, provider())).to.be.rejectedWith(/Only stewards/)

    const state = {}
    const recording = await start(state)
    expect(state.started).to.deep.equal({ meetingId: 'meeting-rec-1' })
    expect(recording).to.include({ status: 'recording', roomName: 'Main Studio', startedBy: 'Maria Steward' })
    await expect(start()).to.be.rejectedWith(/already being recorded/)
  })

  it('needs recording in the group\'s plan to start or watch a recording, but not to stop or delete one', async () => {
    await turnOn(true)
    const state = { remote: { status: 'UPLOADED', downloadUrl: 'https://provider.example/file.mp4', fileSize: 10, durationSeconds: 5 } }
    const recording = await start(state)
    await refreshLiveRoomRecordings({ groupId: group.id, wait: true }, provider(state))
    try {
      await setPlan('pro')
      const error = await start().catch(err => err)
      expect(error.message).to.match(/plan doesn't include recording live rooms/)
      expect(error.extensions).to.include({ code: 'HYLO_PRO_FEATURE_REQUIRED', feature: 'recording' })
      await expect(liveRoomRecordingUrl({ userId: member.id, recordingId: recording.id }, provider(state))).to.be.rejectedWith(/plan doesn't include recording/)
      const listed = await groupLiveRoomRecordings({ userId: steward.id, groupId: group.id }, provider(state))
      expect(listed).to.deep.include({ canRecord: false, recordings: [] })
      // Without Pro at all it says so
      await bookshelf.knex('hylo_pro_subscriptions').where('group_id', group.id).del()
      await expect(start()).to.be.rejectedWith(/needs Hylo Pro/)
      // A steward can still clear out what was recorded before
      await deleteLiveRoomRecording({ userId: steward.id, recordingId: recording.id }, { deleteFile: async () => {} })
      expect(await bookshelf.knex('live_room_recordings').where('id', recording.id).first()).to.be.undefined
    } finally {
      await setPlan('pro_plus')
    }
  })

  it('does not start once the group has no recording time or storage left', async () => {
    await turnOn(true)
    for (const key of ['USAGE_ALLOWANCE_RECORDING_SECONDS', 'USAGE_ALLOWANCE_STORAGE_BYTES']) {
      process.env[key] = '0'
      try {
        const error = await start().catch(err => err)
        expect(error.extensions.code).to.equal('USAGE_LIMIT_REACHED')
      } finally {
        delete process.env[key]
      }
    }
  })

  it('copies a finished recording into private storage and counts its time and size', async () => {
    await turnOn(true)
    const state = {}
    await start(state)
    const stopped = await stopLiveRoomRecording({ userId: steward.id, roomId: room.id }, provider(state))
    expect(stopped.status).to.equal('processing')

    // The provider is still finishing the file: nothing is copied yet
    state.remote = { status: 'UPLOADING' }
    let listed = await groupLiveRoomRecordings({ userId: member.id, groupId: group.id }, provider(state))
    expect(listed.recordings.map(r => r.status)).to.deep.equal(['processing'])
    expect(state.copied).to.be.undefined

    state.remote = { status: 'UPLOADED', downloadUrl: 'https://provider.example/file.mp4', fileSize: 5000000, durationSeconds: 125, stoppedAt: '2026-11-18T10:02:05.000Z' }
    listed = await groupLiveRoomRecordings({ userId: member.id, groupId: group.id }, provider(state))
    expect(listed.recordings[0]).to.include({ status: 'ready', durationSeconds: 125, fileSize: 5000000 })
    expect(listed.canRecord).to.be.false
    expect(state.copied.url).to.equal('https://provider.example/file.mp4')
    expect(state.copied.key).to.match(new RegExp(`/private/group/${group.id}/room-recordings/`))
    expect((await canUse(group.id, 'recording_seconds')).used).to.equal(125)
    expect((await canUse(group.id, 'storage_bytes')).used).to.equal(5000000)

    // Looking again copies and counts nothing more
    delete state.copied
    await refreshLiveRoomRecordings({ groupId: group.id, wait: true }, provider(state))
    expect(state.copied).to.be.undefined
    expect((await canUse(group.id, 'storage_bytes')).used).to.equal(5000000)
  })

  it('gives a link to members of the group only, and only once the file is ready', async () => {
    await turnOn(true)
    const state = {}
    const recording = await start(state)
    await expect(liveRoomRecordingUrl({ userId: member.id, recordingId: recording.id }, provider(state))).to.be.rejectedWith(/not ready/)

    state.remote = { status: 'UPLOADED', downloadUrl: 'https://provider.example/file.mp4', fileSize: 10, durationSeconds: 5 }
    await refreshLiveRoomRecordings({ groupId: group.id, wait: true }, provider(state))
    const link = await liveRoomRecordingUrl({ userId: member.id, recordingId: recording.id }, provider(state))
    expect(link).to.deep.equal({ url: 'https://storage.example/signed', expiresInSeconds: 3600 })
    expect(state.signed.key).to.equal(state.copied.key)
    await expect(liveRoomRecordingUrl({ userId: outsider.id, recordingId: recording.id }, provider(state))).to.be.rejectedWith(/Only members/)
    await expect(groupLiveRoomRecordings({ userId: outsider.id, groupId: group.id }, provider(state))).to.be.rejectedWith(/Only members/)
  })

  it('shows a recording of a room in a space only to people who can see the room', async () => {
    await turnOn(true)
    // A room posted in a space is the parent group's, and so are its recordings
    const space = await factories.group({ type: 'space', parent_id: group.id }).save()
    await steward.joinGroup(space)
    const post = await factories.post({ type: 'live_room', user_id: steward.id, is_public: false }).save()
    await post.groups().attach(space.id)
    const [row] = await bookshelf.knex('live_rooms').insert({ group_id: group.id, post_id: post.id, name: 'Space Studio', mode: 'video', provider_meeting_id: 'meeting-rec-space' }).returning('id')
    const state = { remote: { status: 'UPLOADED', downloadUrl: 'https://provider.example/file.mp4', fileSize: 10, durationSeconds: 5 } }
    const recording = await startLiveRoomRecording({ userId: steward.id, roomId: row.id || row }, provider(state))
    await refreshLiveRoomRecordings({ groupId: group.id, wait: true }, provider(state))

    const names = async userId => (await groupLiveRoomRecordings({ userId, groupId: group.id }, provider(state))).recordings.map(found => found.roomName)
    expect(await names(steward.id)).to.include('Space Studio')
    expect(await liveRoomRecordingUrl({ userId: steward.id, recordingId: recording.id }, provider(state))).to.include({ expiresInSeconds: 3600 })
    // A member of the parent who is not in the space cannot see the room, so not its recording
    expect(await names(member.id)).not.to.include('Space Studio')
    await expect(liveRoomRecordingUrl({ userId: member.id, recordingId: recording.id }, provider(state))).to.be.rejectedWith(/Recording not found/)
  })

  it('lets a steward delete a recording, which removes the file and gives the storage back', async () => {
    await turnOn(true)
    const state = { remote: { status: 'UPLOADED', downloadUrl: 'https://provider.example/file.mp4', fileSize: 7000, durationSeconds: 60 } }
    const recording = await start(state)
    await expect(deleteLiveRoomRecording({ userId: steward.id, recordingId: recording.id })).to.be.rejectedWith(/not finished/)
    await refreshLiveRoomRecordings({ groupId: group.id, wait: true }, provider(state))
    expect((await canUse(group.id, 'storage_bytes')).used).to.equal(7000)

    await expect(deleteLiveRoomRecording({ userId: member.id, recordingId: recording.id })).to.be.rejectedWith(/Only stewards/)
    let deleted
    await deleteLiveRoomRecording({ userId: steward.id, recordingId: recording.id }, { deleteFile: async key => { deleted = key } })
    expect(deleted).to.equal(state.copied.key)
    expect((await canUse(group.id, 'storage_bytes')).used).to.equal(0)
    // The time spent recording was still spent
    expect((await canUse(group.id, 'recording_seconds')).used).to.equal(60)
    const listed = await groupLiveRoomRecordings({ userId: steward.id, groupId: group.id }, provider(state))
    expect(listed.recordings).to.deep.equal([])
    expect(listed.canManage).to.be.true
  })

  it('tries again when a copy fails, and drops a recording the provider lost', async () => {
    await turnOn(true)
    const state = { remote: { status: 'UPLOADED', downloadUrl: 'https://provider.example/file.mp4', fileSize: 10, durationSeconds: 5 } }
    await start(state)
    await refreshLiveRoomRecordings({ groupId: group.id, wait: true }, { ...provider(state), copyFile: async () => { throw new Error('storage is down') } })
    let row = await bookshelf.knex('live_room_recordings').where('group_id', group.id).first()
    expect(row).to.include({ status: 'processing', error: 'storage is down' })
    await refreshLiveRoomRecordings({ groupId: group.id, wait: true }, provider(state))
    row = await bookshelf.knex('live_room_recordings').where('group_id', group.id).first()
    expect(row.status).to.equal('ready')

    await bookshelf.knex('live_room_recordings').where('id', row.id).update({ status: 'processing' })
    state.remote = { status: 'ERRORED' }
    const listed = await groupLiveRoomRecordings({ userId: steward.id, groupId: group.id }, provider(state))
    expect(listed.recordings).to.deep.equal([])
    expect(listed.canRecord).to.be.true
  })
})
