// WorkBuddy 云服务数据层：小程序日常业务不再调用飞书或其他外部接口。
const { createMiniProgramWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk/miniprogram')
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics')
const exerciseSeed = require('./exercise-seed')

const publicConfig = {
  endpoint: 'https://mp-api.app.workbuddy.host',
  publishableKey: 'wbpk_wsiWK12nBSC1UQ7vT68Uoq_HO8MZU1b5BGoHY2DHfCRs2duczmwhcpw'
}

const cloud = createMiniProgramWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  publishableKey: publicConfig.publishableKey,
  wx: createDiagnosticWx(wx)
})

function unwrap(result) {
  if (result && result.error) throw result.error
  return result && result.data
}

// AI/镜像同步可能写入 reviewNote 或 coachFeedback 草稿（reviewed=false）；
// 会员端只认已确认发布的点评，避免草稿提前暴露。
function isPublishedNote(item, field) {
  return !!(item && item.reviewed === true && String(item[field] || '').trim())
}

function isPublishedUploadReview(item) {
  return !!(item && item.status === 'reviewed' && String(item.reviewNote || '').trim())
}

function withTimeout(promise, timeout, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeout)
    Promise.resolve(promise).then(
      result => { clearTimeout(timer); resolve(result) },
      err => { clearTimeout(timer); reject(err) }
    )
  })
}

async function getSession() {
  const result = await withTimeout(cloud.auth.getSession(), 8000, '登录状态检查超时，请重试')
  return unwrap(result)
}

async function ensureSession() {
  let session = null
  try {
    session = await getSession()
  } catch (err) {
    // 本地登录态检查失败时继续尝试重新登录，避免旧会话阻塞页面。
    console.warn('getSession:', err)
  }
  if (session) return session

  const login = await withTimeout(new Promise((resolve, reject) => {
    wx.login({
      success: res => resolve(res),
      fail: reject
    })
  }), 10000, '微信登录超时，请重新点击登录')

  const appid = wx.getAccountInfoSync().miniProgram.appId
  const result = await withTimeout(
    cloud.auth.signInWithWechat(login.code, appid),
    15000,
    '网络登录超时，请检查网络后重试'
  )
  session = unwrap(result)
  if (!session) throw new Error('登录失败，请重试')
  return session
}

function rowToObject(row) {
  if (!row) return null
  const data = row.data || {}
  return {
    _id: String(row.id),
    ...data,
    // 兼容未写入 data 的记录（如反馈）：行上的创建/更新时间兜底，方便排序和判断未读
    createdAt: data.createdAt || row.created_at || '',
    updatedAt: data.updatedAt || row.updated_at || '',
    memberId: row.member_id || data.memberId || '',
    ownerId: row.owner_id || ''
  }
}

function today() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

// 记录的实际发生日期（训练/饮食/睡眠/体测用 date，体测单用 testDate，缺失时退回创建时间的日期部分）
function recordDay(item) {
  if (!item) return ''
  const raw = String(item.date || item.testDate || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const stamp = String(item.createdAt || item.updatedAt || '')
  return /^\d{4}-\d{2}-\d{2}/.test(stamp) ? stamp.slice(0, 10) : ''
}

// 时间轴排序：按发生日期倒序；同一天按写入时间倒序。补记的旧日期会回到它应在的位置。
function sortByDayDesc(list) {
  return [...(list || [])].sort((a, b) => {
    const dayDiff = recordDay(b).localeCompare(recordDay(a))
    if (dayDiff !== 0) return dayDiff
    return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
  })
}

// 计划分两类：阶段方案 phase（整个阶段的大方案、实现预期、注意事项）与日常计划 daily（每天的动作训练）
function planTypeOf(plan) {
  if (!plan) return 'daily'
  if (plan.planType === 'phase' || plan.planType === 'daily') return plan.planType
  return plan.sourceTable === '训练阶段方案' ? 'phase' : 'daily'
}

function isDuplicateKeyError(err) {
  const msg = String((err && (err.message || err.details || err.code)) || '')
  return /duplicate key|23505|unique/i.test(msg)
}

function generateBindCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 8; i++) {
    const randomByte = new Uint8Array(1)
    try {
      if (wx.getRandomValues) wx.getRandomValues(randomByte)
    } catch (err) {
      // 部分开发者工具环境会返回全 0，继续使用 Math.random 兜底。
    }
    const fallbackIndex = Math.floor(Math.random() * alphabet.length)
    code += alphabet[(randomByte[0] + fallbackIndex + i) % alphabet.length]
  }
  // 防止异常随机源产生 AAAAAAAA 这类无法接受的全重复绑定码。
  if (/^([A-Z2-9])\1{7}$/.test(code)) {
    const lastIndex = alphabet.indexOf(code[7])
    code = code.slice(0, 7) + alphabet[(lastIndex + 1) % alphabet.length]
  }
  return code
}

async function getProfile(session) {
  const result = await withTimeout(
    cloud.database.from('profiles').select('*').eq('owner_id', session.user.id).maybeSingle(),
    15000, '读取用户身份超时，请检查网络'
  )
  return unwrap(result)
}

function profileStatus(profile) {
  const data = (profile && profile.data) || {}
  return data.status || 'active'
}

function profileIsAdmin(profile) {
  const data = (profile && profile.data) || {}
  return data.isAdmin === true || data.isAdmin === 'true'
}

function loginResult(openid, profile) {
  const data = (profile && profile.data) || {}
  const status = profileStatus(profile)
  const isAdmin = profileIsAdmin(profile)
  return {
    success: true,
    openid,
    role: profile.role,
    status,
    isAdmin,
    userInfo: { ...data, _id: openid, openid, role: profile.role, status, isAdmin },
    isNew: false
  }
}

async function requireCoach(session) {
  const profile = await getProfile(session)
  if (!profile || profile.role !== 'coach') throw new Error('仅教练可以执行此操作')
  const status = profileStatus(profile)
  if (status === 'pending') throw new Error('教练账号正在等待管理员审核')
  if (status === 'disabled') throw new Error('教练账号已停用，请联系管理员')
  return profile
}

async function listRecords(kind, options = {}) {
  await ensureSession()
  let query = cloud.database.from('records').select('*').eq('kind', kind)
  if (options.memberId) query = query.eq('member_id', options.memberId)
  const rows = unwrap(await withTimeout(
    query.order('created_at', { ascending: false }).limit(options.limit || 100),
    25000, '加载数据超时，请检查网络后重试'
  )) || []
  return rows.map(rowToObject)
}

async function insertRecord(kind, data, memberId) {
  await ensureSession()
  const payload = { ...data }
  delete payload.owner_id
  const result = await withTimeout(cloud.database.from('records').insert({
    kind,
    member_id: memberId || data.memberId || null,
    data: payload
  }).select().single(), 25000, '保存数据超时，请检查网络后重试')
  return rowToObject(unwrap(result))
}

async function updateRecord(kind, id, data) {
  await ensureSession()
  const existing = unwrap(await withTimeout(cloud.database.from('records').select('*')
    .eq('kind', kind).eq('id', id).maybeSingle(), 20000, '读取记录超时，请检查网络'))
  if (!existing) throw new Error('记录不存在或无权修改')
  // data 是整列 jsonb，更新时必须先合并原内容，否则教练点评会抹掉会员原始提交。
  const patch = {}
  for (const [key, value] of Object.entries(data || {})) {
    if (value !== undefined) patch[key] = value
  }
  const merged = { ...(existing.data || {}), ...patch }
  const result = await withTimeout(cloud.database.from('records').update({ data: merged })
    .eq('kind', kind).eq('id', id).select(), 25000, '保存修改超时，请检查网络')
  const rows = unwrap(result) || []
  if (!rows.length) throw new Error('记录不存在或无权修改')
  return rowToObject(rows[0])
}

async function deleteRecord(kind, id) {
  await ensureSession()
  const rows = unwrap(await withTimeout(
    cloud.database.from('records').delete().eq('kind', kind).eq('id', id).select(),
    20000, '删除记录超时，请检查网络'
  )) || []
  if (!rows.length) throw new Error('记录不存在或无权删除')
}

async function getExercises(params = {}) {
  let rows = unwrap(await cloud.database.from('exercises').select('*').order('sort_order', { ascending: true }).limit(100)) || []
  if (!rows.length) {
    const inserted = unwrap(await cloud.database.from('exercises').upsert(
      exerciseSeed.map((item, index) => ({ id: `seed-${index + 1}`, data: item, sort_order: index + 1 })),
      { ignoreDuplicates: true }
    ).select()) || []
    rows = inserted
  }
  let list = rows.map(rowToObject)
  if (params.action === 'detail') return list.find(item => item._id === params.exerciseId) || null
  if (params.recommend) list = list.slice(0, params.limit || 4)
  else list = list.slice(0, params.limit || 50)
  return list
}

async function signOut() {
  try {
    unwrap(await cloud.auth.signOut())
  } catch (err) {
    // 本地退出必须完成；远端会话已过期时不影响清理。
    console.warn('cloud signOut:', err)
  }
  return { success: true }
}

async function login(params = {}) {
  const session = await ensureSession()
  const openid = session.user.id
  if (params.action === 'register') {
    const current = await getProfile(session)
    // 教练账号必须通过邀请码或管理员审核开通，不能自助注册
    if (params.role === 'coach') throw new Error('教练账号请通过「申请成为教练」入口开通')
    if (current && current.role !== 'member') throw new Error('当前微信已注册为其他身份，请使用对应账号登录')
    const currentData = (current && current.data) || {}
    const data = {
      ...currentData,
      role: 'member',
      nickName: params.nickName || currentData.nickName || '微信用户',
      avatar: params.avatar || currentData.avatar || '',
      coachId: params.coachId || currentData.coachId || ''
    }
    const payload = { role: 'member', data }
    const result = current
      ? await cloud.database.from('profiles').update({ ...payload, updated_at: new Date().toISOString() }).eq('owner_id', openid).select().single()
      : await cloud.database.from('profiles').insert(payload).select().single()
    return loginResult(openid, unwrap(result))
  }
  const profile = await getProfile(session)
  if (!profile) return { success: true, openid, role: null, userInfo: { _id: openid, openid, nickName: '微信用户', avatar: '' }, isNew: true }
  return loginResult(openid, profile)
}

async function applyCoach(params = {}) {
  await ensureSession()
  const code = String(params.inviteCode || '').trim().toUpperCase()
  const nickName = String(params.nickName || '').trim().slice(0, 20)
  const result = unwrap(await withTimeout(
    cloud.database.rpc('apply_coach', { p_code: code || null, p_nick: nickName || null }),
    20000, '提交申请超时，请检查网络后重试'
  ))
  return result || { success: true }
}

async function coachAdmin(params = {}) {
  const session = await ensureSession()
  const profile = await getProfile(session)
  if (!profileIsAdmin(profile)) throw new Error('仅管理员可操作')
  const action = params.action || 'list'
  if (action === 'list') {
    const [profilesRes, membersRes, invitesRes] = await Promise.all([
      cloud.database.from('profiles').select('*').eq('role', 'coach').limit(300),
      cloud.database.from('members').select('*').limit(1000),
      cloud.database.from('coach_invites').select('*').order('created_at', { ascending: false }).limit(100)
    ])
    const memberCounts = {}
    for (const m of (unwrap(membersRes) || [])) memberCounts[m.owner_id] = (memberCounts[m.owner_id] || 0) + 1
    const coaches = (unwrap(profilesRes) || []).map(row => {
      const data = row.data || {}
      return {
        openid: row.owner_id,
        nickName: data.nickName || '微信用户',
        avatar: data.avatar || data.avatarUrl || '',
        status: data.status || 'active',
        isAdmin: data.isAdmin === true || data.isAdmin === 'true',
        joinedAt: data.joinedAt || row.updated_at || '',
        memberCount: memberCounts[row.owner_id] || 0,
        isSelf: row.owner_id === session.user.id
      }
    })
    coaches.sort((a, b) => String(b.joinedAt).localeCompare(String(a.joinedAt)))
    const invites = (unwrap(invitesRes) || []).map(row => ({
      code: row.code,
      createdAt: row.created_at || '',
      usedBy: row.used_by || '',
      usedAt: row.used_at || '',
      used: !!row.used_by
    }))
    return {
      success: true,
      coaches,
      invites,
      pendingCount: coaches.filter(c => c.status === 'pending').length,
      activeCount: coaches.filter(c => c.status === 'active').length,
      disabledCount: coaches.filter(c => c.status === 'disabled').length
    }
  }
  if (action === 'createInvite') {
    const result = unwrap(await withTimeout(
      cloud.database.rpc('admin_create_invite', {}),
      20000, '生成邀请码超时，请检查网络后重试'
    ))
    return result || { success: true }
  }
  if (action === 'deleteInvite') {
    const result = unwrap(await withTimeout(
      cloud.database.rpc('admin_delete_invite', { p_code: params.code || '' }),
      20000, '撤销邀请码超时，请检查网络后重试'
    ))
    return result || { success: true }
  }
  if (action === 'setStatus') {
    const result = unwrap(await withTimeout(
      cloud.database.rpc('admin_set_coach_status', { p_target: params.openid || '', p_status: params.status || '' }),
      20000, '更新教练状态超时，请检查网络后重试'
    ))
    return result || { success: true }
  }
  throw new Error('不支持的教练管理操作')
}

// 计划是否已被会员完成打卡：按计划天数统计有效打卡日期数；教练重新编辑计划（updatedAt 更新）后重新计算。
function planCompletion(plan, logs = []) {
  const required = Math.max(1, (plan && plan.days && plan.days.length) || 1)
  const ref = (plan && (plan.updatedAt || plan.createdAt)) || ''
  const related = (logs || []).filter(log => log && log.planId === plan._id && Number(log.duration) > 0)
  const dates = new Set()
  for (const log of related) {
    const stamp = log.completedAt || log.createdAt || ''
    if (ref && stamp && String(stamp) < String(ref)) continue
    if (log.date) dates.add(log.date)
  }
  const latest = related[0]
  const completedByMember = plan.status === 'active' && dates.size >= required
  return {
    completedByMember,
    completedAt: completedByMember ? ((latest && (latest.completedAt || latest.createdAt)) || '') : '',
    checkinCount: related.length,
    lastCheckinDate: latest ? latest.date || '' : ''
  }
}

async function getPlan(params = {}) {
  const action = params.action || 'list'
  if (action === 'detail') {
    // 计划+阶段方案记录较多，直接取足量再按 id 查找，避免老记录被 limit 截掉
    const rows = await listRecords('plan', { limit: 500 })
    return rows.find(item => item._id === params.planId) || null
  }
  const session = await ensureSession()
  const profile = await getProfile(session)
  const isCoach = !!(profile && profile.role === 'coach' && profileStatus(profile) === 'active')
  const planType = params.planType === 'phase' ? 'phase' : 'daily'
  const memberId = params.memberId || await getBodyMemberId(session)
  let plans
  if (memberId) {
    plans = await listRecords('plan', { memberId, limit: 500 })
  } else {
    if (!isCoach) return []
    plans = await listRecords('plan', { limit: 500 })
  }
  plans = plans.filter(item => planTypeOf(item) === planType)
  // 草稿只对教练可见
  if (!isCoach) plans = plans.filter(item => item.status !== 'draft')
  if (planType === 'phase') {
    if (params.status) plans = plans.filter(item => item.status === params.status)
    return plans.slice(0, params.limit || 200)
  }
  if (action === 'today' || action === 'current') {
    if (!memberId) return null
    const logs = await listRecords('log', { memberId, limit: 1000 })
    const activePlans = plans.filter(item => item.status === 'active')
    const plan = activePlans.find(item => !planCompletion(item, logs).completedByMember) || activePlans[0] || null
    if (action === 'current') return plan
    if (!plan) return null
    const days = plan.days || []
    return { plan, weekProgress: days.length ? Math.round(days.filter(d => d.completed).length / days.length * 100) : 0 }
  }
  if (params.status) {
    const logs = await listRecords('log', { memberId: memberId || undefined, limit: 2000 })
    const withState = plans.map(item => ({ ...item, ...planCompletion(item, logs) }))
    if (params.status === 'active') plans = withState.filter(item => item.status === 'active' && !item.completedByMember)
    else if (params.status === 'completed') {
      plans = withState.filter(item => item.completedByMember || (params.includeArchived && item.status === 'archived'))
    } else plans = withState.filter(item => item.status === params.status)
  }
  return plans.slice(0, params.limit || 200)
}

async function createPlan(params) {
  const session = await ensureSession()
  const profile = await getProfile(session)
  const isCoach = !!(profile && profile.role === 'coach' && profileStatus(profile) === 'active')
  const action = params.action || 'create'
  if (action === 'delete') return deleteRecord('plan', params.planId)
  if (action === 'publish') {
    await requireCoach(session)
    const target = unwrap(await cloud.database.from('records').select('*')
      .eq('kind', 'plan').eq('id', params.planId).maybeSingle())
    if (!target) throw new Error('计划不存在或无权发布')
    const memberId = target.member_id || (target.data && target.data.memberId)
    if (!memberId) throw new Error('该计划未指定会员，无法发布')
    // 同类型互斥：发布阶段方案只归档旧的阶段方案，发布日常计划只归档旧的日常计划
    const targetType = planTypeOf(target.data)
    const existing = await listRecords('plan', { memberId, limit: 500 })
    for (const item of existing.filter(x => x.status === 'active' && planTypeOf(x) === targetType && String(x._id) !== String(params.planId))) {
      await updateRecord('plan', item._id, { status: 'archived' })
    }
    return updateRecord('plan', params.planId, { status: 'active', publishedAt: new Date().toISOString() })
  }
  if (action === 'archive') {
    await requireCoach(session)
    return updateRecord('plan', params.planId, { status: 'archived', archivedAt: new Date().toISOString() })
  }
  if (action === 'update') {
    const exercises = params.exercises || (params.days && params.days[0] ? params.days[0].exercises : undefined)
    const days = params.days || (exercises ? [{ day: 1, title: '第1天', exercises, completed: false }] : undefined)
    const patch = {
      title: params.name || params.title,
      name: params.name || params.title,
      exercises,
      goal: params.goal,
      difficulty: params.difficulty,
      duration: params.duration,
      description: params.description,
      assessmentId: params.assessmentId,
      days,
      updatedAt: new Date().toISOString()
    }
    // 阶段方案专属字段（仅当调用方传入时才写入，避免覆盖已有内容）
    if (params.planType === 'phase' || params.planType === 'daily') patch.planType = params.planType
    if (params.startDate !== undefined) patch.startDate = params.startDate || ''
    if (params.endDate !== undefined) patch.endDate = params.endDate || ''
    if (params.expectation !== undefined) patch.expectation = params.expectation || ''
    if (params.precautions !== undefined) patch.precautions = params.precautions || ''
    return updateRecord('plan', params.planId, patch)
  }
  const planType = params.planType === 'phase' ? 'phase' : 'daily'
  const memberId = params.memberId || await getBodyMemberId(session)
  if (!memberId) throw new Error(planType === 'phase' ? '请先选择阶段方案所属会员' : '请先绑定教练后再创建计划')
  if (isCoach && params.memberId) {
    const member = unwrap(await cloud.database.from('members').select('*').eq('id', params.memberId).maybeSingle())
    if (!member) throw new Error('会员不存在')
  }
  if (planType === 'phase') {
    const title = params.title || params.name || '阶段方案'
    const status = ['draft', 'active', 'archived'].includes(params.status) ? params.status : 'draft'
    // 直接以进行中保存时，先将该会员原进行中的阶段方案归档
    if (status === 'active') {
      const existing = await listRecords('plan', { memberId, limit: 500 })
      for (const item of existing.filter(x => planTypeOf(x) === 'phase' && x.status === 'active')) {
        await updateRecord('plan', item._id, { status: 'archived' })
      }
    }
    return insertRecord('plan', {
      memberId, coachId: isCoach ? session.user.id : '',
      planType: 'phase', title, name: title,
      goal: params.goal || '', difficulty: params.difficulty || 2,
      duration: 0, description: params.description || '',
      expectation: params.expectation || '', precautions: params.precautions || '',
      startDate: params.startDate || '', endDate: params.endDate || '',
      exercises: [], days: [], status,
      assessmentId: params.assessmentId || '',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    }, memberId)
  }
  const days = (params.days && params.days.length ? params.days : [{ day: 1, title: '第1天', exercises: params.exercises || [] }])
    .map(day => ({ ...day, completed: false, exercises: (day.exercises || []).map((ex, index) => ({
      exerciseId: ex.exerciseId || ex._id || ex.id || `temp-${index}`,
      name: ex.name || '', category: ex.category || ex.muscle || '', level: ex.level || '',
      coverUrl: ex.coverUrl || ex.image || '', videoUrl: ex.videoUrl || '', sets: ex.sets || 3,
      reps: ex.reps ? String(ex.reps) : '10-12', rest: ex.rest || 60,
      weight: ex.weight != null ? String(ex.weight) : (ex.rm != null ? String(ex.rm) : ''),
      notes: ex.notes || '', completed: false
    })) }))
  const exercises = days[0] ? days[0].exercises : []
  const title = params.title || params.name || '训练计划'
  return insertRecord('plan', {
    memberId, coachId: isCoach ? session.user.id : '', planType: 'daily', title, name: title,
    goal: params.goal || 'strength', difficulty: params.difficulty || 2,
    duration: params.duration || 45, description: params.description || '', exercises, days,
    status: params.status || 'draft', assessmentId: params.assessmentId || '',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  }, memberId)
}

async function saveLog(params = {}) {
  const action = params.action || 'saveWorkout'
  const session = await ensureSession()
  const memberId = await getBodyMemberId(session)
  if (action === 'list') return memberId ? sortByDayDesc(await listRecords('log', { memberId, limit: params.limit || 365 })) : []
  if (action === 'listCoach') { await requireCoach(session); return sortByDayDesc(await listRecords('log', { limit: params.limit || 300 })) }
  if (action === 'review') {
    await requireCoach(session)
    return updateRecord('log', params.id, { reviewNote: params.reviewNote || '', reviewed: true, reviewedAt: new Date().toISOString() })
  }
  if (action === 'stats' || action === 'dashboard') {
    if (!memberId) return { totalWorkouts: 0, totalLogs: 0, totalDuration: 0, totalCalories: 0, streakDays: 0, todayCount: 0, weekCount: 0, week: [] }
    const logs = await listRecords('log', { memberId, limit: 1000 })
    const days = [...new Set(logs.map(log => log.date).filter(Boolean))].sort()
    const dates = new Set(days)
    let cursor = new Date(today() + 'T00:00:00Z')
    if (!dates.has(today())) cursor.setUTCDate(cursor.getUTCDate() - 1)
    let streakDays = 0
    while (dates.has(cursor.toISOString().slice(0, 10))) { streakDays++; cursor.setUTCDate(cursor.getUTCDate() - 1) }
    const week = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(Date.now() - (6 - index) * 86400000 + 8 * 3600 * 1000).toISOString().slice(0, 10)
      const dayLogs = logs.filter(log => log.date === date)
      return { date, count: dayLogs.length, duration: dayLogs.reduce((sum, log) => sum + Number(log.duration || 0), 0), completed: dayLogs.length > 0 }
    })
    return {
      totalWorkouts: days.length, totalLogs: logs.length,
      totalDuration: logs.reduce((sum, log) => sum + Number(log.duration || 0), 0),
      totalCalories: logs.reduce((sum, log) => sum + Number(log.calories || 0), 0),
      streakDays, todayCount: logs.filter(log => log.date === today()).length,
      weekCount: week.filter(day => day.completed).length, week
    }
  }
  if (action === 'startWorkout') return { success: true }
  if (action === 'toggleExercise') {
    const plan = await getPlan({ action: 'detail', planId: params.planId })
    if (!plan) throw new Error('计划不存在')
    plan.days = (plan.days || []).map(day => ({ ...day, exercises: (day.exercises || []).map(ex => ex.exerciseId === params.exerciseId ? { ...ex, completed: params.completed } : ex) }))
    plan.days = plan.days.map(day => ({ ...day, completed: day.exercises.length > 0 && day.exercises.every(ex => ex.completed) }))
    // 计划属于教练，会员无权直接改写；会员打卡只写训练日志，进度更新失败不影响打卡。
    try {
      await updateRecord('plan', plan._id, { days: plan.days })
    } catch (err) {
      console.warn('plan progress skipped:', err)
    }
    if (params.completed) await insertRecord('log', { memberId: plan.memberId || memberId, planId: plan._id, exerciseId: params.exerciseId, date: today(), duration: 0, completedAt: new Date().toISOString() }, plan.memberId || memberId)
    return { success: true }
  }
  if (!memberId) throw new Error('请先绑定教练后再记录训练')
  const duration = Math.round(Number(params.duration) || 0)
  if (duration < 1 || duration > 600) throw new Error('训练时长需在1到600分钟之间')
  // 支持补记之前的训练：默认今天，可传 YYYY-MM-DD，但不能晚于今天
  const rawDate = String(params.date || '').trim()
  const logDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : today()
  if (logDate > today()) throw new Error('训练日期不能晚于今天')
  if (logDate < '2020-01-01') throw new Error('训练日期不正确')
  const member = unwrap(await cloud.database.from('members').select('*').eq('id', memberId).maybeSingle())
  const log = await insertRecord('log', {
    memberId, memberName: (member && member.data && member.data.name) || '',
    planId: params.planId || '', workoutName: params.workoutName || '自主训练',
    date: logDate, duration, completedExercises: params.completedExercises || [], feedback: params.feedback || '',
    rating: params.rating || 0, createdAt: new Date().toISOString()
  }, memberId)
  return { success: true, logId: log._id }
}

async function getBodyMemberId(session) {
  const claim = unwrap(await cloud.database.from('member_claims').select('member_id').eq('owner_id', session.user.id).maybeSingle())
  if (claim && claim.member_id) return claim.member_id
  const profile = await getProfile(session)
  return (profile && profile.data && profile.data.memberId) || ''
}

async function bodyData() {
  const session = await ensureSession()
  const memberId = await getBodyMemberId(session)
  if (!memberId) return []
  return sortByDayDesc(await listRecords('assessment', { memberId, limit: 365 }))
}

async function assessments(params = {}) {
  const action = params.action || 'list'
  if (action === 'delete') return deleteRecord('assessment', params.assessmentId)
  if (action === 'detail') return (await listRecords('assessment', { limit: 500 })).find(item => item._id === params.assessmentId) || null
  if (action === 'latest') {
    const list = sortByDayDesc(await listRecords('assessment', { memberId: params.memberId, limit: 50 }))
    return list[0] || null
  }
  if (action === 'create' || action === 'update') {
    const id = params.assessmentId || params._id
    const payload = { ...params }
    // 教练写了体测反馈时记录时间与发布标记，用于会员端未读提示
    if (payload.coachFeedback && String(payload.coachFeedback).trim()) {
      payload.reviewed = true
      if (!payload.reviewedAt) payload.reviewedAt = new Date().toISOString()
    }
    if (action === 'update' && id) return updateRecord('assessment', id, payload)
    return insertRecord('assessment', payload, payload.memberId)
  }
  return sortByDayDesc(await listRecords('assessment', { memberId: params.memberId, limit: params.limit || 365 }))
}

async function assessmentUploads(params = {}) {
  const action = params.action || 'listMine'
  const session = await ensureSession()
  if (action === 'listCoach') { await requireCoach(session); return sortByDayDesc(await listRecords('assessment_upload', { limit: params.pageSize || 200 })) }
  if (action === 'listMine') {
    const memberId = await getBodyMemberId(session)
    return memberId ? sortByDayDesc(await listRecords('assessment_upload', { memberId, limit: 365 })) : []
  }
  if (action === 'listByMember') {
    if (!params.memberId) return []
    return sortByDayDesc(await listRecords('assessment_upload', { memberId: params.memberId, limit: 365 }))
  }
  if (action === 'delete') {
    if (!params.id) throw new Error('缺少体测单编号')
    return deleteRecord('assessment_upload', params.id)
  }
  if (action === 'review') {
    await requireCoach(session)
    return updateRecord('assessment_upload', params.id, {
      status: params.status || 'reviewed',
      reviewNote: params.reviewNote || '',
      reviewedAt: new Date().toISOString()
    })
  }
  if (action === 'createForMember') {
    await requireCoach(session)
    const memberId = params.memberId || params.memberRecordId
    if (!memberId) throw new Error('请先选择会员')
    return insertRecord('assessment_upload', { ...params, memberId, status: 'pending' }, memberId)
  }
  const memberId = await getBodyMemberId(session)
  if (!memberId) throw new Error('请先绑定教练后再上传体测单')
  const member = unwrap(await cloud.database.from('members').select('*').eq('id', memberId).maybeSingle())
  const memberName = (member && member.data && member.data.name) || params.uploaderName || params.memberName || ''
  return insertRecord('assessment_upload', {
    ...params, memberName, uploaderName: memberName, status: 'pending'
  }, memberId)
}

async function dietCheckins(params = {}) {
  const action = params.action || 'listMine'
  const session = await ensureSession()
  const memberId = await getBodyMemberId(session)
  if (action === 'summary') {
    if (!memberId) return { total: 0, today: 0, todayCount: 0, days: 0, week: 0, latest: null }
    const list = sortByDayDesc(await listRecords('diet', { memberId, limit: 365 }))
    const weekStart = new Date(Date.now() - 6 * 86400000 + 8 * 3600 * 1000).toISOString().slice(0, 10)
    const todayCount = list.filter(item => item.date === today()).length
    return {
      total: list.length, today: todayCount, todayCount,
      days: new Set(list.map(item => item.date).filter(Boolean)).size,
      week: list.filter(item => item.date >= weekStart).length,
      latest: list[0] || null
    }
  }
  if (action === 'listCoach') { await requireCoach(session); return sortByDayDesc(await listRecords('diet', { limit: params.limit || 300 })) }
  if (action === 'listMine') return memberId ? sortByDayDesc(await listRecords('diet', { memberId, limit: params.limit || 365 })) : []
  if (action === 'delete') {
    if (!params.id) throw new Error('缺少打卡记录编号')
    return deleteRecord('diet', params.id)
  }
  if (action === 'review') { await requireCoach(session); return updateRecord('diet', params.id, { reviewNote: params.reviewNote || '', reviewed: true, reviewedAt: new Date().toISOString() }) }
  if (!memberId) throw new Error('请先绑定教练后再饮食打卡')
  const member = unwrap(await cloud.database.from('members').select('*').eq('id', memberId).maybeSingle())
  const memberName = params.memberName || (member && member.data && member.data.name) || ''
  return insertRecord('diet', { ...params, memberName, date: params.date || today() }, memberId)
}

function calcSleepMinutes(bedTime, wakeTime) {
  const [bh, bm] = String(bedTime || '').split(':').map(Number)
  const [wh, wm] = String(wakeTime || '').split(':').map(Number)
  if ([bh, bm, wh, wm].some(n => !Number.isFinite(n))) return 0
  const bed = bh * 60 + bm
  const wake = wh * 60 + wm
  if (wake === bed) return 0
  return wake > bed ? wake - bed : 1440 - bed + wake
}

async function sleepLogs(params = {}) {
  const session = await ensureSession()
  const memberId = await getBodyMemberId(session)
  const action = params.action || 'list'
  if (action === 'coachMember') {
    await requireCoach(session)
    const targetId = params.memberId
    if (!targetId) throw new Error('缺少会员编号')
    const list = sortByDayDesc(await listRecords('sleep', { memberId: targetId, limit: params.limit || 365 }))
    if (!list.length) return { count: 0, latest: null, avgDuration: 0, avgQuality: 0, records: [] }
    return {
      count: list.length,
      latest: list[0],
      avgDuration: Math.round(list.reduce((s, x) => s + (Number(x.durationMinutes) || 0), 0) / list.length),
      avgQuality: Math.round(list.reduce((s, x) => s + (Number(x.quality) || 0), 0) / list.length * 10) / 10,
      records: list
    }
  }
  if (action === 'list') return memberId ? sortByDayDesc(await listRecords('sleep', { memberId, limit: params.limit || 365 })) : []
  if (action === 'summary') {
    const list = memberId ? sortByDayDesc(await listRecords('sleep', { memberId, limit: params.limit || 365 })) : []
    if (!list.length) return { count: 0, latest: null, avgDuration: 0, avgQuality: 0 }
    return {
      count: list.length,
      latest: list[0],
      avgDuration: Math.round(list.reduce((s, x) => s + (Number(x.durationMinutes) || 0), 0) / list.length),
      avgQuality: Math.round(list.reduce((s, x) => s + (Number(x.quality) || 0), 0) / list.length * 10) / 10
    }
  }
  if (action === 'create') {
    if (!memberId) throw new Error('请先绑定教练后再记录睡眠')
    const bedTime = String(params.bedTime || '')
    const wakeTime = String(params.wakeTime || '')
    if (!/^\d{2}:\d{2}$/.test(bedTime) || !/^\d{2}:\d{2}$/.test(wakeTime)) {
      throw new Error('请选择入睡和醒来时间')
    }
    const durationMinutes = calcSleepMinutes(bedTime, wakeTime)
    if (durationMinutes <= 0) throw new Error('入睡和醒来时间不能相同')
    if (durationMinutes > 16 * 60) throw new Error('睡眠时长超过16小时，请确认时间是否填反')
    const quality = Number(params.quality)
    if (!Number.isInteger(quality) || quality < 1 || quality > 10) {
      throw new Error('请给睡眠质量打 1~10 分')
    }
    // 支持补记/回看之前某一晚：默认今天，可传 YYYY-MM-DD，不能晚于今天；同一晚再次保存视为修改
    const rawDate = String(params.date || '').trim()
    const logDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : today()
    if (logDate > today()) throw new Error('睡眠日期不能晚于今天')
    if (logDate < '2020-01-01') throw new Error('睡眠日期不正确')
    const payload = {
      date: logDate,
      bedTime,
      wakeTime,
      durationMinutes,
      quality,
      note: String(params.note || '').trim().slice(0, 100)
    }
    const existingList = memberId ? await listRecords('sleep', { memberId, limit: 500 }) : []
    const existing = existingList.find(item => item.date === logDate)
    if (existing) {
      const updated = await updateRecord('sleep', existing._id, { ...payload, updatedAt: new Date().toISOString() })
      return { success: true, updated: true, record: updated }
    }
    const record = await insertRecord('sleep', { ...payload, createdAt: new Date().toISOString() }, memberId)
    return { success: true, updated: false, record }
  }
  if (action === 'delete') return deleteRecord('sleep', params.id)
  throw new Error('不支持的睡眠操作')
}

async function dashboard() {
  const session = await ensureSession()
  const profile = await getProfile(session)
  if (profile && profile.role === 'coach' && profileStatus(profile) === 'active') {
    const [uploads, diets, logs, members, plans, feedbacks] = await Promise.all([
      listRecords('assessment_upload', { limit: 500 }),
      listRecords('diet', { limit: 500 }),
      listRecords('log', { limit: 1000 }),
      listMembers(),
      listRecords('plan', { limit: 500 }),
      listRecords('feedback', { limit: 500 }).catch(() => [])
    ])
    const cutoff = new Date(Date.now() - 2 * 86400000 + 8 * 3600 * 1000).toISOString().slice(0, 10)
    const inactive = members.filter(member => !logs.some(log => log.memberId === member.recordId && log.date >= cutoff)).length
    const dailyPlans = plans.filter(plan => planTypeOf(plan) === 'daily')
    const phasePlans = plans.filter(plan => planTypeOf(plan) === 'phase')
    const activePlans = dailyPlans.filter(plan => plan.status === 'active')
    const donePlans = activePlans.filter(plan => planCompletion(plan, logs).completedByMember)
    const pendingAssessments = uploads.filter(item => item.status !== 'reviewed').length
    const pendingDiet = diets.filter(item => !item.reviewed).length
    const pendingLogs = logs.filter(item => !item.reviewed).length
    return {
      role: 'coach', pendingAssessments, pendingDiet, pendingLogs,
      pendingTotal: pendingAssessments + pendingDiet + pendingLogs,
      inactiveMembers: inactive, memberCount: members.length,
      activePlans: activePlans.length - donePlans.length,
      draftPlans: dailyPlans.filter(plan => plan.status === 'draft').length,
      completedPlans: donePlans.length + dailyPlans.filter(plan => plan.status === 'archived').length,
      activePhases: phasePlans.filter(plan => plan.status === 'active').length,
      draftPhases: phasePlans.filter(plan => plan.status === 'draft').length,
      pendingFeedback: feedbacks.filter(item => item.status !== 'resolved').length
    }
  }
  const memberId = await getBodyMemberId(session)
  const nickName = (profile && profile.data && profile.data.nickName) || ''
  if (!memberId) return { role: 'member', bound: false, plan: null, todayCompleted: false, feedback: null, latestAssessment: null, memberName: '', nickName }
  const memberRow = await cloud.database.from('members').select('*').eq('id', memberId).maybeSingle().then(unwrap).catch(() => null)
  const memberName = (memberRow && memberRow.data && memberRow.data.name) || ''
  const [plans, logs, diets, tests, uploads, sleeps] = await Promise.all([
    listRecords('plan', { memberId, limit: 500 }), listRecords('log', { memberId, limit: 100 }),
    listRecords('diet', { memberId, limit: 100 }), listRecords('assessment', { memberId, limit: 100 }),
    listRecords('assessment_upload', { memberId, limit: 100 }), listRecords('sleep', { memberId, limit: 100 })
  ])
  const feedback = logs.filter(item => isPublishedNote(item, 'reviewNote'))
    .concat(diets.filter(item => isPublishedNote(item, 'reviewNote')),
      tests.filter(item => isPublishedNote(item, 'coachFeedback')),
      uploads.filter(item => isPublishedUploadReview(item)).map(item => ({
        ...item, coachFeedback: item.reviewNote, source: 'assessment_upload'
      })))
    .sort((a, b) => String(b.reviewedAt || b.date || b.testDate || '').localeCompare(String(a.reviewedAt || a.date || a.testDate || '')))[0] || null
  const activePlans = plans.filter(item => planTypeOf(item) === 'daily' && item.status === 'active')
  const phase = plans.find(item => planTypeOf(item) === 'phase' && item.status === 'active') || null
  const plan = activePlans.find(item => !planCompletion(item, logs).completedByMember) || activePlans[0] || null
  const planState = plan ? planCompletion(plan, logs) : { completedByMember: false, completedAt: '' }
  const planTodayDone = plan
    ? logs.some(item => item.date === today() && (!item.planId || item.planId === plan._id))
    : false
  const sleepList = sortByDayDesc(sleeps)
  const sleep = sleepList.length ? {
    count: sleepList.length,
    latest: sleepList[0],
    avgDuration: Math.round(sleepList.reduce((s, x) => s + (Number(x.durationMinutes) || 0), 0) / sleepList.length),
    avgQuality: Math.round(sleepList.reduce((s, x) => s + (Number(x.quality) || 0), 0) / sleepList.length * 10) / 10
  } : { count: 0, latest: null, avgDuration: 0, avgQuality: 0 }
  return {
    role: 'member', bound: true, plan, phase,
    memberName, nickName,
    planCompleted: planState.completedByMember,
    planCompletedAt: planState.completedAt || '',
    planUpdatedAt: plan ? plan.updatedAt || plan.createdAt || '' : '',
    todayCompleted: plan ? (planTodayDone || planState.completedByMember) : logs.some(item => item.date === today()),
    feedback,
    latestAssessment: sortByDayDesc(tests)[0] || null,
    sleep
  }
}

// 红点提醒数据：
// 教练 = 待处理（体测/饮食/训练点评/反馈）+ 管理员待审核教练数；
// 会员 = 教练回复的意见反馈 + 教练点评（训练/饮食/体测），由前端按本地已读记录算未读数。
async function notify() {
  const session = await ensureSession()
  const profile = await getProfile(session)
  if (!profile) return { role: 'guest', total: 0 }
  if (profile.role === 'coach') {
    if (profileStatus(profile) !== 'active') return { role: 'coach', total: 0, pendingCoaches: 0 }
    const dash = await dashboard()
    let pendingCoaches = 0
    if (profileIsAdmin(profile)) {
      const rows = unwrap(await cloud.database.from('profiles').select('owner_id,data').eq('role', 'coach').limit(300)) || []
      pendingCoaches = rows.filter(row => {
        const data = row.data || {}
        return (data.status || 'active') === 'pending'
      }).length
    }
    const total = (dash.pendingAssessments || 0) + (dash.pendingDiet || 0) + (dash.pendingLogs || 0) + (dash.pendingFeedback || 0) + pendingCoaches
    return {
      role: 'coach',
      pendingAssessments: dash.pendingAssessments || 0,
      pendingDiet: dash.pendingDiet || 0,
      pendingLogs: dash.pendingLogs || 0,
      pendingFeedback: dash.pendingFeedback || 0,
      pendingCoaches,
      total
    }
  }
  const memberId = await getBodyMemberId(session)
  if (!memberId) return { role: 'member', bound: false, total: 0, feedbackReplies: [], reviews: [] }
  const [feedbacks, logs, diets, tests, uploads] = await Promise.all([
    listRecords('feedback', { limit: 200 }).catch(() => []),
    listRecords('log', { memberId, limit: 100 }).catch(() => []),
    listRecords('diet', { memberId, limit: 100 }).catch(() => []),
    listRecords('assessment', { memberId, limit: 100 }).catch(() => []),
    listRecords('assessment_upload', { memberId, limit: 100 }).catch(() => [])
  ])
  const feedbackReplies = feedbacks
    .filter(item => String(item.reply || '').trim())
    .map(item => ({ id: item._id, ts: String(item.repliedAt || item.updatedAt || item.createdAt || '') }))
    .filter(item => item.id && item.ts)
  const reviews = []
  const pushReviews = (source, items, field) => {
    for (const item of items || []) {
      if (!isPublishedNote(item, field)) continue
      const ts = String(item.reviewedAt || item.updatedAt || item.date || item.testDate || item.createdAt || '')
      if (item._id && ts) reviews.push({ source, id: item._id, ts })
    }
  }
  pushReviews('log', logs, 'reviewNote')
  pushReviews('diet', diets, 'reviewNote')
  pushReviews('assessment', tests, 'coachFeedback')
  for (const item of uploads || []) {
    if (!isPublishedUploadReview(item)) continue
    const ts = String(item.reviewedAt || item.updatedAt || item.testDate || item.createdAt || '')
    if (item._id && ts) reviews.push({ source: 'upload', id: item._id, ts })
  }
  return { role: 'member', bound: true, feedbackReplies, reviews }
}

async function listMembers() {
  const session = await ensureSession()
  const profile = await getProfile(session)
  const coachActive = !!(profile && profile.role === 'coach' && profileStatus(profile) === 'active')
  let rows
  if (coachActive) {
    rows = unwrap(await cloud.database.from('members').select('*').order('created_at', { ascending: false }).limit(200)) || []
  } else {
    rows = unwrap(await cloud.database.from('members').select('*').eq('id', profile && profile.data.memberId).limit(1)) || []
  }
  const members = []
  for (const row of rows) {
    let data = row.data || {}
    if (coachActive && (!data.bindCode || /^([A-Z2-9])\1{7}$/.test(data.bindCode))) {
      data = { ...data, bindCode: generateBindCode() }
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          unwrap(await cloud.database.from('members').update({ data }).eq('id', row.id).select())
          break
        } catch (err) {
          if (!isDuplicateKeyError(err) || attempt === 3) throw err
          data = { ...data, bindCode: generateBindCode() }
        }
      }
    }
    const tests = coachActive ? await listRecords('assessment', { memberId: row.id, limit: 100 }) : []
    const latest = tests[0]
    const first = tests[tests.length - 1]
    members.push({
      ...data, recordId: row.id, _id: row.id, initial: (data.name || '?').slice(0, 1),
      status: data.status || 'active', statusRaw: data.statusRaw || (data.status === 'active' ? '活跃' : '停用'),
      testCount: tests.length, latestTestDate: latest ? latest.date : '', latestWeight: latest ? latest.weight : '',
      weightDelta: latest && first ? Math.round((Number(latest.weight) - Number(first.weight)) * 10) / 10 : 0
    })
  }
  return members
}

async function saveMember(params) {
  const session = await ensureSession()
  await requireCoach(session)
  const id = params.recordId || `member-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const data = { ...params }
  delete data.recordId
  if (params.recordId) {
    // 依赖 RLS：不是本人名下会员时查不到，明确提示而不是静默失败
    const existing = unwrap(await cloud.database.from('members').select('*').eq('id', id).maybeSingle())
    if (!existing) throw new Error('会员不存在或无权修改')
  }
  const needsCode = !data.bindCode || /^([A-Z2-9])\1{7}$/.test(data.bindCode)
  if (needsCode) data.bindCode = generateBindCode()
  let result
  for (let attempt = 0; ; attempt++) {
    try {
      const row = { id, owner_id: session.user.id, data, created_at: new Date().toISOString() }
      result = params.recordId
        ? await cloud.database.from('members').update({ data }).eq('id', id).select().single()
        : await cloud.database.from('members').insert(row).select().single()
      break
    } catch (err) {
      if (needsCode && attempt < 3 && isDuplicateKeyError(err)) {
        data.bindCode = generateBindCode()
        continue
      }
      throw err
    }
  }
  return rowToObject(unwrap(result))
}

async function getMemberDetail(recordId) {
  const session = await ensureSession()
  await requireCoach(session)
  const member = unwrap(await cloud.database.from('members').select('*').eq('id', recordId).maybeSingle())
  if (!member) throw new Error('会员不存在')
  const tests = await listRecords('assessment', { memberId: recordId, limit: 100 })
  return { member: { ...member.data, recordId, _id: recordId }, tests }
}

async function bindingStatus() {
  const session = await ensureSession()
  const profile = await getProfile(session)
  if (!profile || profile.role !== 'member') return { bound: false, reason: 'coach' }
  const claim = unwrap(await cloud.database.from('member_claims').select('member_id').eq('owner_id', session.user.id).maybeSingle())
  const memberId = claim && claim.member_id
  const member = memberId ? unwrap(await cloud.database.from('members').select('*').eq('id', memberId).maybeSingle()) : null
  return { bound: !!(member && member.owner_id), memberId: memberId || '', coachId: member ? member.owner_id : '', member: member ? { ...member.data, recordId: member.id } : null }
}

async function bindCoach(code) {
  const session = await ensureSession()
  const profile = await getProfile(session)
  if (!profile || profile.role !== 'member') throw new Error('仅会员可以绑定教练')
  const normalized = String(code || '').trim().toUpperCase()
  if (!/^[A-Z2-9]{8}$/.test(normalized)) throw new Error('请输入8位绑定码')
  const existing = await bindingStatus()
  if (existing.bound) throw new Error('已绑定教练，请先解绑')
  // 由服务端安全函数按绑定码匹配会员，避免前端遍历其他教练的私有会员数据。
  const result = unwrap(await cloud.database.rpc('bind_coach_by_code', { p_code: normalized }))
  if (!result || result.success !== true) throw new Error((result && result.message) || '绑定失败')
  return { success: true, memberId: result.member_id, coachId: result.coach_id }
}

async function unbindCoach() {
  const session = await ensureSession()
  const status = await bindingStatus()
  if (!status.bound) return { success: true }
  unwrap(await cloud.database.from('member_claims').delete().eq('owner_id', session.user.id).select())
  return { success: true }
}

function encodeStoragePath(path) {
  return String(path || '').split('/').map(segment => encodeURIComponent(segment)).join('/')
}

async function compressToTemp(src, quality) {
  if (!wx.compressImage) return ''
  return withTimeout(new Promise((resolve, reject) => {
    wx.compressImage({ src, quality, success: res => resolve(res.tempFilePath || ''), fail: reject })
  }), 10000, '图片压缩超时')
}

async function readBase64(filePath) {
  return withTimeout(new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: res => resolve(res.data || ''),
      fail: err => reject(new Error(`读取图片失败：${(err && err.errMsg) || '未知错误'}`))
    })
  }), 15000, '读取图片超时')
}

async function imageToDataUrl(filePath, ext) {
  let source = filePath
  let mime = ext === 'png' ? 'image/png' : 'image/jpeg'
  try {
    const compressed = await compressToTemp(filePath, 60)
    if (compressed) {
      source = compressed
      mime = 'image/jpeg'
    }
  } catch (e) {
    console.warn('compressImage skipped:', e && e.message || e && e.errMsg)
  }
  let base64 = await readBase64(source)
  // 压缩后仍然过大时再压一次，避免单条 JSONB 记录过大导致写入失败。
  if (base64.length > 1.5 * 1024 * 1024) {
    try {
      const smaller = await compressToTemp(source, 30)
      if (smaller) base64 = await readBase64(smaller)
    } catch (e) {
      console.warn('second compress skipped:', e && e.message || e && e.errMsg)
    }
  }
  if (!base64 || base64.length < 16) throw new Error('图片内容为空，请重新选择照片')
  return `data:${mime};base64,${base64}`
}

async function uploadFile(cloudPath, filePath) {
  // 小程序端 wx.request 直接 POST ArrayBuffer 在开发者工具中会生成 0 字节空文件，
  // 因此统一使用压缩后的内嵌图片随记录保存，会员端与教练端都能稳定看到原图。
  const safeName = String(cloudPath || `${Date.now()}.jpg`).replace(/^\/+/, '').replace(/\.\./g, '')
  const ext = safeName.split('.').pop().toLowerCase()
  if (!filePath) throw new Error('图片路径为空，请重新选择照片')
  return imageToDataUrl(filePath, ext)
}

async function resolveImageUrl(fileID) {
  if (!fileID) return ''
  if (String(fileID).startsWith('data:')) return fileID
  const urls = await resolveFiles([fileID]).catch(() => ({}))
  return urls[fileID] || ''
}

async function resolveFiles(ids = []) {
  const cloudIds = (ids || []).filter(id => id && !String(id).startsWith('data:'))
  if (!cloudIds.length) return {}
  const result = await cloud.storage.createSignedUrls(cloudIds, 3600)
  const data = unwrap(result) || []
  const urls = {}
  for (const item of data) {
    if (item && item.path) urls[item.path] = item.signedUrl || item.signed_url || item.url || ''
  }
  return urls
}

async function updateProfile(params = {}) {
  const session = await ensureSession()
  const profile = await getProfile(session)
  if (!profile) throw new Error('请先登录')
  const current = profile.data || {}
  const nextNick = String(params.nickName == null ? current.nickName || '' : params.nickName).trim()
  if (!nextNick) throw new Error('请填写昵称')
  if (nextNick.length > 20) throw new Error('昵称最多 20 个字')
  const avatar = params.avatar === undefined ? (current.avatar || '') : String(params.avatar || '')
  const data = { ...current, nickName: nextNick, avatar, avatarUrl: avatar }
  const result = await cloud.database.from('profiles')
    .update({ data, updated_at: new Date().toISOString() })
    .eq('owner_id', session.user.id).select().single()
  const row = unwrap(result)
  const merged = (row && row.data) || data
  return { success: true, userInfo: { _id: session.user.id, openid: session.user.id, role: profile.role, ...merged } }
}

async function feedback(params = {}) {
  const session = await ensureSession()
  const profile = await getProfile(session)
  if (!profile) throw new Error('请先登录')
  const action = params.action || 'create'
  if (action === 'create') {
    const content = String(params.content || '').trim()
    if (!content) throw new Error('请先写下你的意见或问题')
    if (content.length > 500) throw new Error('反馈内容最多 500 字')
    const contact = String(params.contact || '').trim()
    if (contact.length > 60) throw new Error('联系方式最多 60 个字')
    const type = ['功能建议', '使用问题', '其他'].includes(params.type) ? params.type : '功能建议'
    let memberId = null
    let submitter = ''
    if (profile.role === 'coach' && profileStatus(profile) === 'active') {
      submitter = (profile.data && profile.data.nickName) || '教练'
    } else {
      memberId = await getBodyMemberId(session)
      if (memberId) {
        const row = unwrap(await cloud.database.from('members').select('*').eq('id', memberId).maybeSingle())
        submitter = (row && row.data && row.data.name) || ''
      }
      if (!submitter) submitter = (profile.data && profile.data.nickName) || '会员'
    }
    return insertRecord('feedback', { content, contact, type, role: profile.role, submitter, status: 'open' }, memberId)
  }
  if (action === 'list') {
    // 教练角色可看到所有反馈；会员受 RLS 限制，只能看到自己提交的反馈
    return listRecords('feedback', { limit: params.limit || 200 })
  }
  if (action === 'resolve') {
    await requireCoach(session)
    const status = params.status === 'open' ? 'open' : 'resolved'
    // 只改状态，不动已有的回复内容，避免点「重新打开/标记已处理」把回复清掉
    const patch = {
      status,
      resolvedAt: status === 'resolved' ? new Date().toISOString() : ''
    }
    if (typeof params.reply === 'string' && params.reply.trim()) {
      patch.reply = params.reply.trim()
      patch.repliedAt = new Date().toISOString()
    }
    return updateRecord('feedback', params.id, patch)
  }
  if (action === 'reply') {
    await requireCoach(session)
    const reply = String(params.reply || '').trim()
    if (!reply) throw new Error('请先填写回复内容')
    if (reply.length > 300) throw new Error('回复内容最多 300 字')
    const now = new Date().toISOString()
    const patch = { reply, repliedAt: now }
    // 回复默认同时标记为已处理；传 resolve:false 则只回复不改状态
    if (params.resolve !== false) {
      patch.status = 'resolved'
      patch.resolvedAt = now
    }
    return updateRecord('feedback', params.id, patch)
  }
  if (action === 'delete') {
    await deleteRecord('feedback', params.id)
    return { success: true }
  }
  throw new Error('不支持的反馈操作')
}

async function importFeishuData(payload) {
  const session = await ensureSession()
  await requireCoach(session)
  const members = Array.isArray(payload.members) ? payload.members : []
  const tests = Array.isArray(payload.bodyTests) ? payload.bodyTests : []
  for (const item of members) {
    const id = String(item.recordId || item.id || `member-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
    unwrap(await cloud.database.from('members').upsert({ id, owner_id: session.user.id, data: item, created_at: new Date().toISOString() }).select())
  }
  for (const item of tests) await insertRecord('assessment', item, item.memberRecordId || item.memberId)
  return { success: true, members: members.length, bodyTests: tests.length }
}

const api = {
  login, signOut, getPlan, getExercises, saveLog, createPlan, assessments, bodyData, assessmentUploads, dietCheckins, sleep: params => sleepLogs(params), dashboard,
  listMembers: () => listMembers(),
  feishu: async params => {
    if (params.action === 'listMembers') return listMembers()
    if (params.action === 'memberDetail') return getMemberDetail(params.recordId)
    if (params.action === 'listBindings') {
      const session = await ensureSession()
      await requireCoach(session)
      const rows = unwrap(await cloud.database.from('members').select('*').limit(200)) || []
      return rows.filter(row => row.data && row.data.boundOpenid).map(row => ({ memberRecordId: row.id, wxOpenid: row.data.boundOpenid }))
    }
    if (params.action === 'listCandidates') {
      const session = await ensureSession()
      await requireCoach(session)
      const rows = unwrap(await cloud.database.from('profiles').select('*').eq('role', 'member').limit(50)) || []
      return rows.map(row => ({ openid: row.owner_id, role: row.role, nickName: row.data.nickName || '微信会员', bound: false }))
    }
    if (params.action === 'bind' || params.action === 'unbind') {
      const session = await ensureSession()
      await requireCoach(session)
      const current = unwrap(await cloud.database.from('members').select('*').eq('id', params.recordId).maybeSingle())
      if (!current) throw new Error('会员不存在')
      const data = { ...current.data, boundOpenid: params.action === 'bind' ? params.wxOpenid : '' }
      unwrap(await cloud.database.from('members').update({ data }).eq('id', params.recordId).select())
      if (params.action === 'bind') {
        const target = unwrap(await cloud.database.from('profiles').select('*').eq('owner_id', params.wxOpenid).maybeSingle())
        if (target) {
          unwrap(await cloud.database.from('profiles').update({ data: { ...target.data, memberId: params.recordId }, updated_at: new Date().toISOString() }).eq('owner_id', params.wxOpenid).select())
          unwrap(await cloud.database.from('member_claims').upsert({ owner_id: params.wxOpenid, member_id: params.recordId }).select())
        }
      } else if (params.wxOpenid) {
        unwrap(await cloud.database.from('member_claims').delete().eq('owner_id', params.wxOpenid).select())
      }
      return { success: true }
    }
    if (params.action === 'import') return importFeishuData(params.payload)
    throw new Error('日常运行已不依赖飞书，请使用小程序会员管理')
  },
  resolveFiles,
  resolveImageUrl,
  saveMember,
  updateProfile,
  feedback,
  notify,
  bindingStatus,
  bindCoach,
  unbindCoach,
  applyCoach,
  coachAdmin,
  importFeishuData
}

async function callFunction(name, data = {}) {
  if (name === 'login') return login(data)
  const method = api[name]
  if (!method) throw new Error('不支持的接口')
  return method(data)
}

module.exports = { cloud, api, callFunction, ensureSession, getSession, uploadFile, resolveFiles, resolveImageUrl, importFeishuData, withTimeout }
