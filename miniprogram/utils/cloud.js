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
    memberId: row.member_id || data.memberId || '',
    ownerId: row.owner_id || ''
  }
}

function today() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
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

async function requireCoach(session) {
  const profile = await getProfile(session)
  if (!profile || profile.role !== 'coach') throw new Error('仅教练可以执行此操作')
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
    const data = {
      role: params.role || 'member',
      nickName: params.nickName || '微信用户',
      avatar: params.avatar || '',
      coachId: params.coachId || ''
    }
    const payload = { role: data.role, data }
    const result = current
      ? await cloud.database.from('profiles').update({ ...payload, updated_at: new Date().toISOString() }).eq('owner_id', openid).select().single()
      : await cloud.database.from('profiles').insert(payload).select().single()
    const profile = unwrap(result)
    return { success: true, openid, role: profile.role, userInfo: { _id: openid, openid, ...profile.data }, isNew: false }
  }
  const profile = await getProfile(session)
  if (!profile) return { success: true, openid, role: null, userInfo: { _id: openid, openid, nickName: '微信用户', avatar: '' }, isNew: true }
  return { success: true, openid, role: profile.role, userInfo: { _id: openid, openid, ...profile.data }, isNew: false }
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
    const rows = await listRecords('plan', { limit: 100 })
    return rows.find(item => item._id === params.planId) || null
  }
  const session = await ensureSession()
  const memberId = params.memberId || await getBodyMemberId(session)
  let plans
  if (memberId) {
    plans = await listRecords('plan', { memberId, limit: 100 })
  } else {
    // 教练端未指定会员时汇总自己名下所有会员的计划
    const profile = await getProfile(session)
    if (!profile || profile.role !== 'coach') return []
    plans = await listRecords('plan', { limit: 500 })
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
  const isCoach = profile && profile.role === 'coach'
  const action = params.action || 'create'
  if (action === 'delete') return deleteRecord('plan', params.planId)
  if (action === 'publish') {
    await requireCoach(session)
    const target = unwrap(await cloud.database.from('records').select('*')
      .eq('kind', 'plan').eq('id', params.planId).maybeSingle())
    if (!target) throw new Error('计划不存在或无权发布')
    const memberId = target.member_id || (target.data && target.data.memberId)
    if (!memberId) throw new Error('该计划未指定会员，无法发布')
    // 发布后才归档该会员原有的进行中计划，保证会员端「进行中」唯一
    const existing = await listRecords('plan', { memberId })
    for (const item of existing.filter(x => x.status === 'active' && String(x._id) !== String(params.planId))) {
      await updateRecord('plan', item._id, { status: 'archived' })
    }
    return updateRecord('plan', params.planId, { status: 'active', publishedAt: new Date().toISOString() })
  }
  if (action === 'update') {
    const exercises = params.exercises || (params.days && params.days[0] ? params.days[0].exercises : undefined)
    const days = params.days || (exercises ? [{ day: 1, title: '第1天', exercises, completed: false }] : undefined)
    return updateRecord('plan', params.planId, {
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
    })
  }
  const memberId = params.memberId || await getBodyMemberId(session)
  if (!memberId) throw new Error('请先绑定教练后再创建计划')
  if (isCoach && params.memberId) {
    const member = unwrap(await cloud.database.from('members').select('*').eq('id', params.memberId).maybeSingle())
    if (!member) throw new Error('会员不存在')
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
    memberId, coachId: isCoach ? session.user.id : '', title, name: title,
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
  if (action === 'list') return memberId ? (await listRecords('log', { memberId, limit: params.limit || 10 })) : []
  if (action === 'listCoach') { await requireCoach(session); return listRecords('log', { limit: params.limit || 100 }) }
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
  const member = unwrap(await cloud.database.from('members').select('*').eq('id', memberId).maybeSingle())
  const log = await insertRecord('log', {
    memberId, memberName: (member && member.data && member.data.name) || '',
    planId: params.planId || '', workoutName: params.workoutName || '自主训练',
    date: today(), duration, completedExercises: params.completedExercises || [], feedback: params.feedback || '',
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
  return listRecords('assessment', { memberId, limit: 100 })
}

async function assessments(params = {}) {
  const action = params.action || 'list'
  if (action === 'delete') return deleteRecord('assessment', params.assessmentId)
  if (action === 'detail') return (await listRecords('assessment', { limit: 500 })).find(item => item._id === params.assessmentId) || null
  if (action === 'latest') {
    const list = await listRecords('assessment', { memberId: params.memberId, limit: 50 })
    return list[0] || null
  }
  if (action === 'create' || action === 'update') {
    const id = params.assessmentId || params._id
    if (action === 'update' && id) return updateRecord('assessment', id, params)
    return insertRecord('assessment', params, params.memberId)
  }
  return listRecords('assessment', { memberId: params.memberId, limit: params.limit || 100 })
}

async function assessmentUploads(params = {}) {
  const action = params.action || 'listMine'
  const session = await ensureSession()
  if (action === 'listCoach') { await requireCoach(session); return listRecords('assessment_upload', { limit: params.pageSize || 50 }) }
  if (action === 'listMine') {
    const memberId = await getBodyMemberId(session)
    return memberId ? listRecords('assessment_upload', { memberId }) : []
  }
  if (action === 'listByMember') {
    if (!params.memberId) return []
    return listRecords('assessment_upload', { memberId: params.memberId, limit: 10 })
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
    const list = await listRecords('diet', { memberId, limit: 100 })
    const weekStart = new Date(Date.now() - 6 * 86400000 + 8 * 3600 * 1000).toISOString().slice(0, 10)
    const todayCount = list.filter(item => item.date === today()).length
    return {
      total: list.length, today: todayCount, todayCount,
      days: new Set(list.map(item => item.date).filter(Boolean)).size,
      week: list.filter(item => item.date >= weekStart).length,
      latest: list[0] || null
    }
  }
  if (action === 'listCoach') { await requireCoach(session); return listRecords('diet', { limit: params.limit || 50 }) }
  if (action === 'listMine') return memberId ? listRecords('diet', { memberId, limit: params.limit || 30 }) : []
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
    const list = await listRecords('sleep', { memberId: targetId, limit: params.limit || 50 })
    if (!list.length) return { count: 0, latest: null, avgDuration: 0, avgQuality: 0, records: [] }
    return {
      count: list.length,
      latest: list[0],
      avgDuration: Math.round(list.reduce((s, x) => s + (Number(x.durationMinutes) || 0), 0) / list.length),
      avgQuality: Math.round(list.reduce((s, x) => s + (Number(x.quality) || 0), 0) / list.length * 10) / 10,
      records: list
    }
  }
  if (action === 'list') return memberId ? listRecords('sleep', { memberId, limit: params.limit || 50 }) : []
  if (action === 'summary') {
    const list = memberId ? await listRecords('sleep', { memberId, limit: params.limit || 50 }) : []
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
    return insertRecord('sleep', {
      date: params.date || today(),
      bedTime,
      wakeTime,
      durationMinutes,
      quality,
      note: String(params.note || '').trim().slice(0, 100),
      createdAt: new Date().toISOString()
    }, memberId)
  }
  if (action === 'delete') return deleteRecord('sleep', params.id)
  throw new Error('不支持的睡眠操作')
}

async function dashboard() {
  const session = await ensureSession()
  const profile = await getProfile(session)
  if (profile && profile.role === 'coach') {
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
    const activePlans = plans.filter(plan => plan.status === 'active')
    const donePlans = activePlans.filter(plan => planCompletion(plan, logs).completedByMember)
    const pendingAssessments = uploads.filter(item => item.status !== 'reviewed').length
    const pendingDiet = diets.filter(item => !item.reviewed).length
    const pendingLogs = logs.filter(item => !item.reviewed).length
    return {
      role: 'coach', pendingAssessments, pendingDiet, pendingLogs,
      pendingTotal: pendingAssessments + pendingDiet + pendingLogs,
      inactiveMembers: inactive, memberCount: members.length,
      activePlans: activePlans.length - donePlans.length,
      draftPlans: plans.filter(plan => plan.status === 'draft').length,
      completedPlans: donePlans.length + plans.filter(plan => plan.status === 'archived').length,
      pendingFeedback: feedbacks.filter(item => item.status !== 'resolved').length
    }
  }
  const memberId = await getBodyMemberId(session)
  const nickName = (profile && profile.data && profile.data.nickName) || ''
  if (!memberId) return { role: 'member', bound: false, plan: null, todayCompleted: false, feedback: null, latestAssessment: null, memberName: '', nickName }
  const memberRow = await cloud.database.from('members').select('*').eq('id', memberId).maybeSingle().then(unwrap).catch(() => null)
  const memberName = (memberRow && memberRow.data && memberRow.data.name) || ''
  const [plans, logs, diets, tests, uploads, sleeps] = await Promise.all([
    listRecords('plan', { memberId, limit: 100 }), listRecords('log', { memberId, limit: 100 }),
    listRecords('diet', { memberId, limit: 100 }), listRecords('assessment', { memberId, limit: 100 }),
    listRecords('assessment_upload', { memberId, limit: 100 }), listRecords('sleep', { memberId, limit: 100 })
  ])
  const feedback = logs.filter(item => item.reviewNote)
    .concat(diets.filter(item => item.reviewNote), tests.filter(item => item.coachFeedback),
      uploads.filter(item => item.reviewNote).map(item => ({
        ...item, coachFeedback: item.reviewNote, source: 'assessment_upload'
      })))
    .sort((a, b) => String(b.reviewedAt || b.date || b.testDate || '').localeCompare(String(a.reviewedAt || a.date || a.testDate || '')))[0] || null
  const activePlans = plans.filter(item => item.status === 'active')
  const plan = activePlans.find(item => !planCompletion(item, logs).completedByMember) || activePlans[0] || null
  const planState = plan ? planCompletion(plan, logs) : { completedByMember: false, completedAt: '' }
  const planTodayDone = plan
    ? logs.some(item => item.date === today() && (!item.planId || item.planId === plan._id))
    : false
  const sleep = sleeps.length ? {
    count: sleeps.length,
    latest: sleeps[0],
    avgDuration: Math.round(sleeps.reduce((s, x) => s + (Number(x.durationMinutes) || 0), 0) / sleeps.length),
    avgQuality: Math.round(sleeps.reduce((s, x) => s + (Number(x.quality) || 0), 0) / sleeps.length * 10) / 10
  } : { count: 0, latest: null, avgDuration: 0, avgQuality: 0 }
  return {
    role: 'member', bound: true, plan,
    memberName, nickName,
    planCompleted: planState.completedByMember,
    planCompletedAt: planState.completedAt || '',
    planUpdatedAt: plan ? plan.updatedAt || plan.createdAt || '' : '',
    todayCompleted: plan ? (planTodayDone || planState.completedByMember) : logs.some(item => item.date === today()),
    feedback,
    latestAssessment: tests[0] || null,
    sleep
  }
}

async function listMembers() {
  const session = await ensureSession()
  const profile = await getProfile(session)
  let rows
  if (profile && profile.role === 'coach') {
    rows = unwrap(await cloud.database.from('members').select('*').order('created_at', { ascending: false }).limit(200)) || []
  } else {
    rows = unwrap(await cloud.database.from('members').select('*').eq('id', profile && profile.data.memberId).limit(1)) || []
  }
  const members = []
  for (const row of rows) {
    let data = row.data || {}
    if (profile && profile.role === 'coach' && (!data.bindCode || /^([A-Z2-9])\1{7}$/.test(data.bindCode))) {
      data = { ...data, bindCode: generateBindCode() }
      unwrap(await cloud.database.from('members').update({ data }).eq('id', row.id).select())
    }
    const tests = profile && profile.role === 'coach' ? await listRecords('assessment', { memberId: row.id, limit: 100 }) : []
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
  const id = params.recordId || `member-${Date.now()}`
  const data = { ...params }
  delete data.recordId
  if (!data.bindCode || /^([A-Z2-9])\1{7}$/.test(data.bindCode)) {
    data.bindCode = generateBindCode()
  }
  const row = { id, owner_id: session.user.id, data, created_at: new Date().toISOString() }
  const result = params.recordId
    ? await cloud.database.from('members').update({ data }).eq('id', id).select().single()
    : await cloud.database.from('members').insert(row).select().single()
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
    if (profile.role === 'coach') {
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
    return updateRecord('feedback', params.id, {
      status,
      reply: params.reply || '',
      resolvedAt: status === 'resolved' ? new Date().toISOString() : ''
    })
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
  bindingStatus,
  bindCoach,
  unbindCoach,
  importFeishuData
}

async function callFunction(name, data = {}) {
  if (name === 'login') return login(data)
  const method = api[name]
  if (!method) throw new Error('不支持的接口')
  return method(data)
}

module.exports = { cloud, api, callFunction, ensureSession, getSession, uploadFile, resolveFiles, resolveImageUrl, importFeishuData, withTimeout }
