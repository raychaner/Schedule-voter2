import { createHash, randomBytes, randomUUID } from 'crypto'
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseClient } from '../storage/database/supabase-client'
import { exchangeWechatCode } from './wechat-login'
import { prepareAvatar } from './poll-avatar'
import {
  CreatePollInput,
  DateAnswers,
  DateNotes,
  DATE_NOTE_LIMIT,
  EditPollInput,
  PollDetail,
  PollListItem,
  PollMember,
  PollMemberRow,
  PollPreview,
  PollRow,
  ProfileIdentity,
} from './polls.types'

const ANSWER_STATUSES = ['free', 'tentative', 'busy'] as const
const DEFAULT_NICKNAME = '临时访客'
const PAGE_SIZE = 1000

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

function isDateKey(key: string): boolean {
  if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false
  const [year, month, day] = key.split('-').map(Number)
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

function candidateRange(dates: string[]): string {
  const sorted = [...dates].sort()
  if (!sorted.length) return ''
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const crossYear = first.slice(0, 4) !== last.slice(0, 4)
  const label = (key: string) => {
    const [year, month, day] = key.split('-').map(Number)
    return `${crossYear ? `${year}年` : ''}${month}月${day}日`
  }
  return first === last ? label(first) : `${label(first)} – ${label(last)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeNickname(value: unknown): string {
  if (typeof value !== 'string') throw new BadRequestException('昵称须为 1–20 个字符')
  const name = value.trim()
  if (!name || name.length > 20) throw new BadRequestException('昵称须为 1–20 个字符')
  return name
}

function guestTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

@Injectable()
export class PollsService {
  private client(): SupabaseClient {
    return getSupabaseClient()
  }

  private async run<T>(query: PromiseLike<{ data: T; error: any }>): Promise<T> {
    const { data, error } = await query
    if (error) {
      if (error.code === '23505') throw new ConflictException('数据已被其他请求修改，请刷新后重试')
      throw new Error(error.message || '数据库操作失败')
    }
    return data
  }

  async createGuest(): Promise<{ token: string }> {
    const token = randomBytes(32).toString('hex')
    await this.run(this.client().from('poll_profiles').insert({
      id: randomUUID(),
      nickname: DEFAULT_NICKNAME,
      guest_token_hash: guestTokenHash(token),
    }))
    return { token }
  }

  async findGuest(token: string): Promise<ProfileIdentity | null> {
    const client = this.client()
    const hash = guestTokenHash(token)
    const guest = await this.run(client.from('poll_profiles').select('id, nickname').eq('guest_token_hash', hash).maybeSingle())
    if (guest) return guest
    const session = await this.run(client.from('poll_wechat_sessions').select('profile_id').eq('token_hash', hash).maybeSingle())
    if (!session) return null
    const profile = await this.run(client.from('poll_profiles').select('id, nickname, avatar_revision').eq('id', session.profile_id).maybeSingle())
    return profile && { id: profile.id, nickname: profile.nickname, wechatLinked: true, ...(profile.avatar_revision ? { avatarRevision: profile.avatar_revision } : {}) }
  }

  async updateAvatar(identity: ProfileIdentity, image: unknown): Promise<{ avatarRevision: string | null }> {
    if (!identity.wechatLinked) throw new ForbiddenException('请先登录微信再设置头像')
    const data = image === null ? null : await prepareAvatar(image)
    const avatarRevision = data ? randomUUID() : null
    const updated = await this.run(this.client().from('poll_profiles')
      .update({ avatar_data: data, avatar_revision: avatarRevision, updated_at: new Date().toISOString() })
      .eq('id', identity.id).select('id').maybeSingle())
    if (!updated) throw new NotFoundException('账号不存在')
    return { avatarRevision }
  }

  async getAvatar(profileId: string): Promise<Buffer> {
    const row = await this.run(this.client().from('poll_profiles').select('avatar_data').eq('id', profileId).maybeSingle())
    if (!row?.avatar_data) throw new NotFoundException('未设置头像')
    return Buffer.from(row.avatar_data, 'base64')
  }

  async getMemberAvatar(pollId: string, memberId: string, viewerId: string): Promise<Buffer> {
    if (!await this.fetchPollRowById(pollId) || !await this.findMembership(pollId, viewerId)) {
      throw new NotFoundException('未找到成员头像')
    }
    const row = await this.run(this.client().from('poll_members').select('member_id')
      .eq('poll_id', pollId).eq('id', memberId).maybeSingle())
    if (!row) throw new NotFoundException('未找到成员头像')
    return this.getAvatar(row.member_id)
  }

  private async fetchAvatarRevisions(profileIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(profileIds)]
    const revisions = new Map<string, string>()
    const client = this.client()
    for (let i = 0; i < ids.length; i += 50) {
      const batch = await this.run(client.from('poll_profiles').select('id, avatar_revision').in('id', ids.slice(i, i + 50)))
      for (const row of batch ?? []) if (row.avatar_revision) revisions.set(row.id, row.avatar_revision)
    }
    return revisions
  }

  async linkWechat(identity: ProfileIdentity, guestToken: string, code: unknown) {
    if (identity.wechatLinked) throw new BadRequestException('当前设备已登录微信')
    const openid = await exchangeWechatCode(code)
    const token = randomBytes(32).toString('hex')
    const result = await this.run(this.client().rpc('link_poll_wechat', {
      p_guest_id: identity.id,
      p_guest_hash: guestTokenHash(guestToken),
      p_openid: openid,
      p_token_hash: guestTokenHash(token),
    }))
    if (result?.status === 'expired') throw new UnauthorizedException('游客会话已失效，请重试')
    if (result?.status !== 'linked') throw new Error('微信登录未完成')
    return { status: 'linked' as const, token, firstLogin: result.firstLogin === true, conflictCount: result.conflictCount, profile: result.profile as ProfileIdentity }
  }

  async resolveWechatMerge(identity: ProfileIdentity, token: string, preference: unknown) {
    if (!identity.wechatLinked) throw new ForbiddenException('请先登录微信')
    if (preference !== 'latest' && preference !== 'guest' && preference !== 'wechat') {
      throw new BadRequestException('请选择如何保留冲突的标注')
    }
    return this.run(this.client().rpc('resolve_poll_wechat_merge', {
      p_profile_id: identity.id,
      p_token_hash: guestTokenHash(token),
      p_preference: preference,
    }))
  }

  async logoutWechat(identity: ProfileIdentity, token: string): Promise<null> {
    await this.run(this.client().from('poll_wechat_sessions').delete()
      .eq('profile_id', identity.id).eq('token_hash', guestTokenHash(token)))
    return null
  }

  async renameProfile(profileId: string, rawNickname: unknown): Promise<ProfileIdentity> {
    const nickname = normalizeNickname(rawNickname)
    const client = this.client()
    const updatedAt = new Date().toISOString()
    await this.run(
      client.from('poll_profiles').update({ nickname, updated_at: updatedAt }).eq('id', profileId).select('id'),
    )
    await this.run(
      client.from('poll_members').update({ nickname, updated_at: updatedAt }).eq('member_id', profileId).select('id'),
    )
    return { id: profileId, nickname }
  }

  private async fetchMemberRowsByPollIds(pollIds: string[]): Promise<PollMemberRow[]> {
    if (!pollIds.length) return []
    const client = this.client()
    const rows: PollMemberRow[] = []
    for (let i = 0; i < pollIds.length; i += 50) {
      const chunk = pollIds.slice(i, i + 50)
      let from = 0
      for (;;) {
        const batch = await this.run(
          client
            .from('poll_members')
            .select('*')
            .in('poll_id', chunk)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1),
        )
        rows.push(...(batch as PollMemberRow[]))
        if ((batch as PollMemberRow[]).length < PAGE_SIZE) break
        from += PAGE_SIZE
      }
    }
    return rows
  }

  private async fetchPollRowsByIds(ids: string[]): Promise<PollRow[]> {
    if (!ids.length) return []
    const client = this.client()
    const rows: PollRow[] = []
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50)
      const batch = await this.run(client.from('polls').select('*').in('id', chunk))
      rows.push(...(batch as PollRow[]))
    }
    return rows
  }

  private async fetchPollRowById(id: string): Promise<PollRow | null> {
    const row = await this.run(this.client().from('polls').select('*').eq('id', id).eq('is_demo', false).maybeSingle())
    return (row as PollRow | null) ?? null
  }

  private async findMembership(pollId: string, profileId: string): Promise<PollMemberRow | null> {
    return this.run(this.client().from('poll_members').select('*')
      .eq('poll_id', pollId).eq('member_id', profileId).maybeSingle())
  }

  private async fetchPollRowByCode(code: string): Promise<PollRow | null> {
    const row = await this.run(
      this.client().from('polls').select('*').eq('code', code).eq('is_demo', false).maybeSingle(),
    )
    return (row as PollRow | null) ?? null
  }

  private buildDetail(p: PollRow, memberRows: PollMemberRow[], identity: ProfileIdentity, avatars?: ReadonlyMap<string, string>): PollDetail {
    const rows = [...memberRows].sort((a, b) => (a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at.localeCompare(b.created_at)))
    const myRow = rows.find(m => m.member_id === identity.id)
    const members: PollMember[] = rows.map(m => {
      const notes = (m.notes ?? {}) as DateNotes
      const avatarRevision = avatars?.get(m.member_id)
      return {
        id: m.id,
        name: m.member_id === identity.id ? `${identity.nickname}(我)` : m.nickname,
        isMe: m.member_id === identity.id,
        submitted: Object.keys(m.answers ?? {}).length > 0,
        answers: { ...(m.answers ?? {}) },
        ...(Object.keys(notes).length ? { notes: { ...notes } } : {}),
        ...(avatarRevision ? { avatarRevision } : {}),
      }
    })
    const candidateDates = [...p.candidate_dates]
    const mine = members.find(m => m.isMe)
    const owner = rows.find(m => m.member_id === p.owner_id)
    const ownerAvatar = avatars?.get(p.owner_id)
    const detail: PollDetail = {
      id: p.id,
      code: p.code,
      title: p.title,
      note: p.note,
      isDemo: !!p.is_demo,
      creator: p.owner_id === identity.id ? '我' : (owner?.nickname ?? ''),
      ...(owner && ownerAvatar ? { creatorAvatar: { memberId: owner.id, revision: ownerAvatar } } : {}),
      createdByMe: p.owner_id === identity.id,
      memberCount: members.length,
      submittedCount: members.filter(m => m.submitted).length,
      myAnswerSubmitted: !!mine?.submitted,
      candidateDates,
      candidateLabel: candidateRange(candidateDates),
      dateTags: { ...(p.date_tags ?? {}) },
      members,
      allFreeDays: 0,
      previews: [],
      ...(myRow ? { answerVersion: String(myRow.answer_version) } : {}),
      ...(p.owner_id === identity.id ? { editVersion: String(p.edit_version) } : {}),
    }

    // Aggregations only count submitted members; every one must explicitly mark free.
    const submitted = members.filter(m => m.submitted)
    const summaries = [...candidateDates].sort().map(key => {
      let free = 0, tentative = 0, busy = 0
      for (const member of submitted) {
        const status = member.answers[key]
        if (status === 'free') free++
        else if (status === 'tentative') tentative++
        else if (status === 'busy') busy++
      }
      const total = submitted.length
      const status = busy > 0 ? 'busy' : tentative > 0 ? 'tentative' : total > 0 && free === total ? 'free' : 'unanswered'
      return { key, status, free, total }
    })
    const showYear = candidateDates.some(key => key.slice(0, 4) !== candidateDates[0]?.slice(0, 4))
    const rank: Record<string, number> = { free: 0, tentative: 1, busy: 2, unanswered: 3 }
    detail.allFreeDays = summaries.filter(d => d.status === 'free').length
    detail.previews = summaries
      .filter(d => d.status !== 'unanswered')
      .sort((a, b) => rank[a.status] - rank[b.status] || b.free - a.free || a.key.localeCompare(b.key))
      .slice(0, 3)
      .map<PollPreview>(d => ({
        dateKey: d.key,
        dateLabel: (showYear ? d.key.slice(0, 4) + '/' : '') + Number(d.key.slice(5, 7)) + '/' + Number(d.key.slice(8, 10)),
        freeCount: d.free,
        totalCount: d.total,
        status: d.status as PollPreview['status'],
      }))
    return detail
  }

  private toListItem(p: PollRow, memberRows: PollMemberRow[], identity: ProfileIdentity, avatars?: ReadonlyMap<string, string>): PollListItem {
    const { members: _members, dateTags: _tags, answerVersion: _av, editVersion: _ev, ...item } = this.buildDetail(p, memberRows, identity, avatars)
    return item
  }

  async list(identity: ProfileIdentity): Promise<PollListItem[]> {
    const client = this.client()
    const joinedMemberships = await this.run(
      client.from('poll_members').select('poll_id').eq('member_id', identity.id).order('created_at', { ascending: false }).range(0, PAGE_SIZE - 1),
    )
    const joinedIds = (joinedMemberships as { poll_id: string }[]).map(r => r.poll_id)
    const ownedRows = (await this.run(
      client.from('polls').select('*').eq('owner_id', identity.id).eq('is_demo', false).order('created_at', { ascending: false }).range(0, PAGE_SIZE - 1),
    )) as PollRow[]
    const joinedRows = await this.fetchPollRowsByIds(joinedIds)
    const byId = new Map<string, PollRow>()
    for (const p of [...ownedRows, ...joinedRows]) if (!p.is_demo) byId.set(p.id, p)
    const ordered = [...byId.values()].sort((a, b) => (a.created_at === b.created_at ? b.id.localeCompare(a.id) : b.created_at.localeCompare(a.created_at)))
    const memberRows = await this.fetchMemberRowsByPollIds(ordered.map(p => p.id))
    const grouped = new Map<string, PollMemberRow[]>()
    for (const m of memberRows) {
      const list = grouped.get(m.poll_id) ?? []
      list.push(m)
      grouped.set(m.poll_id, list)
    }
    const avatars = await this.fetchAvatarRevisions(ordered.map(p => p.owner_id))
    return ordered.map(p => this.toListItem(p, grouped.get(p.id) ?? [], identity, avatars))
  }

  private codeLookups = new Map<string, number[]>()

  private assertCodeRateLimit(profileId: string) {
    const now = Date.now()
    const windowMs = 60_000
    const limit = 30
    if (this.codeLookups.size > 5000) {
      for (const [key, times] of this.codeLookups) {
        const alive = times.filter(t => now - t < windowMs)
        if (alive.length) this.codeLookups.set(key, alive)
        else this.codeLookups.delete(key)
      }
    }
    const recent = (this.codeLookups.get(profileId) || []).filter(t => now - t < windowMs)
    if (recent.length >= limit) throw new HttpException('查询过于频繁，请稍后再试', HttpStatus.TOO_MANY_REQUESTS)
    recent.push(now)
    this.codeLookups.set(profileId, recent)
  }

  async findByCode(code: string, identity: ProfileIdentity): Promise<PollListItem | null> {
    this.assertCodeRateLimit(identity.id)
    if (!/^\d{6}$/.test(code)) return null
    const p = await this.fetchPollRowByCode(code)
    if (!p) return null
    const memberRows = await this.fetchMemberRowsByPollIds([p.id])
    return this.toListItem(p, memberRows, identity)
  }

  private async joinPoll(code: string, identity: ProfileIdentity): Promise<PollRow | null> {
    this.assertCodeRateLimit(identity.id)
    if (!/^\d{6}$/.test(code)) return null
    const p = await this.fetchPollRowByCode(code)
    if (!p) return null
    await this.run(this.client().from('poll_members').upsert({
      poll_id: p.id,
      member_id: identity.id,
      nickname: identity.nickname,
    }, { onConflict: 'poll_id,member_id', ignoreDuplicates: true }))
    return p
  }

  async join(code: string, identity: ProfileIdentity): Promise<PollListItem | null> {
    const p = await this.joinPoll(code, identity)
    return p ? this.toListItem(p, await this.fetchMemberRowsByPollIds([p.id]), identity) : null
  }

  async joinDetail(code: string, identity: ProfileIdentity): Promise<PollDetail | null> {
    const p = await this.joinPoll(code, identity)
    return p ? this.loadDetail(p, identity) : null
  }

  async findById(id: string, identity: ProfileIdentity): Promise<PollListItem | null> {
    const detail = await this.getDetail(id, identity)
    if (!detail) return null
    const { members: _members, dateTags: _tags, answerVersion: _av, editVersion: _ev, ...item } = detail
    return item
  }

  async getDetail(id: string, identity: ProfileIdentity): Promise<PollDetail | null> {
    const p = await this.fetchPollRowById(id)
    if (!p || !await this.findMembership(id, identity.id)) return null
    return this.loadDetail(p, identity)
  }

  private async loadDetail(p: PollRow, identity: ProfileIdentity): Promise<PollDetail> {
    const rows = await this.fetchMemberRowsByPollIds([p.id])
    return this.buildDetail(p, rows, identity, await this.fetchAvatarRevisions(rows.map(row => row.member_id)))
  }

  async create(input: CreatePollInput, identity: ProfileIdentity): Promise<PollListItem> {
    if (!isRecord(input)) throw new BadRequestException('参数格式无效')
    const error = this.validateCreateInput(input, input.candidateDates)
    if (error) throw new BadRequestException(error)
    const client = this.client()

    let pollRow: PollRow | null = null
    for (let attempt = 0; attempt < 10 && !pollRow; attempt++) {
      const code = String(100000 + Math.floor(Math.random() * 900000))
      const result = await client.from('polls').insert({
        id: randomUUID(),
        code,
        title: input.title.trim(),
        note: (input.note ?? '').trim(),
        owner_id: identity.id,
        is_demo: false,
        candidate_dates: [...new Set(input.candidateDates)].sort(),
        date_tags: {},
        edit_version: 1,
      }).select('*').maybeSingle()
      if (result.error) {
        if (result.error.code === '23505') continue
        throw new Error(result.error.message)
      }
      pollRow = result.data as PollRow
    }
    if (!pollRow) throw new Error('暂时无法生成编号，请稍后再试')

    const memberInsert = await client.from('poll_members').insert({
      id: randomUUID(),
      poll_id: pollRow.id,
      member_id: identity.id,
      nickname: identity.nickname,
      answers: {},
      notes: {},
      answer_version: 0,
    }).select('id')
    if (memberInsert.error) {
      await client.from('polls').delete().eq('id', pollRow.id)
      throw new Error(memberInsert.error.message)
    }

    return this.toListItem(pollRow, await this.fetchMemberRowsByPollIds([pollRow.id]), identity)
  }

  private validateCreateInput(input: { title?: unknown; note?: unknown }, candidateDates: unknown): string | null {
    if (typeof input.title !== 'string' || !input.title.trim()) return '主题不能为空'
    if (input.title.length > 32) return '主题最多 32 个字符'
    if (input.note !== undefined && (typeof input.note !== 'string' || input.note.trim().length > 60)) return '补充说明最多 60 个字符'
    if (!Array.isArray(candidateDates) || !candidateDates.length || !candidateDates.every(d => typeof d === 'string' && isDateKey(d))) {
      return '候选日期无效'
    }
    return null
  }

  async saveAnswers(
    id: string,
    answers: unknown,
    notes: unknown,
    expectedVersion: string | undefined,
    identity: ProfileIdentity,
  ): Promise<PollDetail> {
    const p = await this.fetchPollRowById(id)
    if (!p) throw new NotFoundException('未找到统计表')

    const currentRow = await this.findMembership(id, identity.id)
    if (!currentRow) throw new ForbiddenException('请先使用口令加入统计表')
    if (String(currentRow.answer_version) !== expectedVersion) throw new ConflictException('另一页面已保存答卷')

    if (!isRecord(answers)) throw new BadRequestException('日期或标注状态无效')
    const allowed = new Set<string>(p.candidate_dates)
    const clean: DateAnswers = {}
    for (const [key, status] of Object.entries(answers)) {
      if (!allowed.has(key) || typeof status !== 'string' || !ANSWER_STATUSES.includes(status as any)) {
        throw new BadRequestException('日期或标注状态无效')
      }
      clean[key] = status as DateAnswers[string]
    }

    const rawNotes = notes === undefined ? {} : notes
    if (!isRecord(rawNotes)) throw new BadRequestException('日期或备注无效')
    const cleanNotes: DateNotes = {}
    for (const [key, note] of Object.entries(rawNotes)) {
      if (!allowed.has(key) || typeof note !== 'string' || note.length > DATE_NOTE_LIMIT) {
        throw new BadRequestException('日期或备注无效')
      }
      if (note.trim()) cleanNotes[key] = note.trim()
    }

    const savedAt = new Date().toISOString()
    const updated = await this.run(this.client().from('poll_members')
      .update({
        answers: clean,
        notes: cleanNotes,
        answer_version: currentRow.answer_version + 1,
        answer_saved_at: savedAt,
        updated_at: savedAt,
      })
      .eq('id', currentRow.id)
      .eq('answer_version', currentRow.answer_version)
      .select('id'))
    if (!updated?.length) throw new ConflictException('另一页面已保存答卷')

    return (await this.getDetail(id, identity))!
  }

  async edit(id: string, input: EditPollInput, expectedVersion: string | undefined, identity: ProfileIdentity): Promise<PollDetail> {
    const p = await this.fetchPollRowById(id)
    if (!p) throw new NotFoundException('未找到统计表')
    if (p.owner_id !== identity.id || !await this.findMembership(id, identity.id)) throw new ForbiddenException('只有发起人可以编辑')
    if (String(p.edit_version) !== expectedVersion) throw new ConflictException('另一页面已修改统计表')
    if (!isRecord(input) || !Array.isArray(input.addedDates) || !input.addedDates.every(d => typeof d === 'string' && isDateKey(d))) {
      throw new BadRequestException('候选日期无效')
    }
    const candidateDates = [...new Set([...p.candidate_dates, ...input.addedDates])].sort()
    const error = this.validateCreateInput(input, candidateDates)
    if (error) throw new BadRequestException(error)

    const updated = await this.run(
      this.client()
        .from('polls')
        .update({
          title: input.title.trim(),
          note: (input.note ?? '').trim(),
          candidate_dates: candidateDates,
          edit_version: p.edit_version + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('edit_version', p.edit_version)
        .select('id'),
    )
    if (!updated?.length) throw new ConflictException('另一页面已修改统计表')
    return (await this.getDetail(id, identity))!
  }
}
