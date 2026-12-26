// 双端业务链路端到端仿真测试
// 加载真实 miniprogram/utils/cloud.js，用内存数据库模拟 WorkBuddy 云数据库与 RLS，
// 以「教练微信」和「会员微信」两个身份依次调用真实接口，验证提交 -> 审核/点评 -> 回读是否打通。
const path = require('path')
const Module = require('module')
const assert = require('assert')

const ROOT = path.resolve(__dirname, '..')
const CLOUD_JS = path.join(ROOT, 'miniprogram', 'utils', 'cloud.js')

function createHarness() {
  const db = { profiles: [], members: [], records: [], member_claims: [], exercises: [] }
  let seq = 1
  let currentOpenid = ''

  const uid = () => currentOpenid
  const isCoach = () => db.profiles.some(p => p.owner_id === uid() && p.role === 'coach')
  const myClaims = () => db.member_claims.filter(c => c.owner_id === uid()).map(c => c.member_id)

  function allowed(table, row, op) {
    if (table === 'profiles') return row.owner_id === uid()
    if (table === 'exercises') return op === 'select'
    if (table === 'members') {
      if (op === 'insert') return isCoach()
      if (op === 'select') return row.owner_id === uid() || isCoach() || myClaims().includes(row.id)
      return row.owner_id === uid() || isCoach()
    }
    if (table === 'member_claims') {
      if (op === 'select') return row.owner_id === uid() || isCoach()
      return row.owner_id === uid() || isCoach()
    }
    if (table === 'records') {
      if (op === 'insert') return true
      if (op === 'select') return row.owner_id === uid() || isCoach() || myClaims().includes(row.member_id)
      return row.owner_id === uid() || isCoach()
    }
    return false
  }

  function makeQuery(table, op, payload) {
    const filters = []
    const q = {
      select() { return q },
      eq(col, val) { filters.push([col, val]); return q },
      order(col, opts) { q._order = [col, opts && opts.ascending !== false]; return q },
      limit(n) { q._limit = n; return q },
      single() { q._single = true; return q },
      maybeSingle() { q._maybeSingle = true; return q },
      then(resolve, reject) {
        try {
          const result = execute(table, op, payload, filters, q)
          return Promise.resolve(result).then(resolve, reject)
        } catch (err) {
          return Promise.reject(err)
        }
      }
    }
    return q
  }

  function execute(table, op, payload, filters, q) {
    const rows = (db[table] || []).filter(row => allowed(table, row, op === 'update' || op === 'delete' ? 'select' : op))
      .filter(row => filters.every(([col, val]) => row[col] === val))
    if (op === 'select') {
      let list = rows.slice()
      if (q._order) {
        const [col, asc] = q._order
        list.sort((a, b) => {
          const av = String(a[col] == null ? '' : a[col])
          const bv = String(b[col] == null ? '' : b[col])
          return asc ? av.localeCompare(bv) : bv.localeCompare(av)
        })
      }
      if (q._limit) list = list.slice(0, q._limit)
      if (q._single) {
        if (!list.length) return { data: null, error: { message: 'No rows returned' } }
        return { data: list[0], error: null }
      }
      if (q._maybeSingle) return { data: list[0] || null, error: null }
      return { data: list, error: null }
    }
    if (op === 'insert') {
      const row = { id: `r${seq++}`, created_at: new Date().toISOString(), ...payload }
      if (table === 'records' || table === 'members' || table === 'profiles' || table === 'member_claims') {
        row.owner_id = uid() // 真实 RLS WithCheck: owner_id = auth.uid()
      }
      if (!allowed(table, row, 'insert')) return { data: null, error: { message: 'RLS insert denied' } }
      db[table].push(row)
      return { data: q._single ? row : [row], error: null }
    }
    if (op === 'upsert') {
      const items = Array.isArray(payload) ? payload : [payload]
      const out = []
      for (const item of items) {
        const existing = db[table].find(r => r.id === item.id)
        if (existing) {
          Object.assign(existing, item)
          out.push(existing)
        } else {
          const row = { id: item.id || `r${seq++}`, created_at: new Date().toISOString(), ...item }
          if (table === 'records' || table === 'members') row.owner_id = uid()
          db[table].push(row)
          out.push(row)
        }
      }
      return { data: out, error: null }
    }
    if (op === 'update') {
      const targets = db[table].filter(row => allowed(table, row, 'select') && filters.every(([col, val]) => row[col] === val))
      const out = []
      for (const row of targets) {
        if (!allowed(table, row, 'update')) return { data: null, error: { message: 'RLS update denied' } }
        // PostgREST 对 jsonb 列 data 是整列赋值，不做深合并
        Object.assign(row, payload)
        out.push(row)
      }
      return { data: q._single ? (out[0] || null) : out, error: null }
    }
    if (op === 'delete') {
      const targets = db[table].filter(row => allowed(table, row, 'select') && filters.every(([col, val]) => row[col] === val))
      const out = []
      for (const row of targets) {
        if (!allowed(table, row, 'delete')) return { data: null, error: { message: 'RLS delete denied' } }
        out.push(row)
      }
      db[table] = db[table].filter(row => !targets.includes(row))
      return { data: out, error: null }
    }
    throw new Error('Unsupported op ' + op)
  }

  const cloud = {
    auth: {
      getSession: async () => ({ data: currentOpenid ? { user: { id: currentOpenid } } : null, error: null }),
      signInWithWechat: async () => ({ data: { user: { id: currentOpenid } }, error: null }),
      signOut: async () => ({ data: null, error: null }),
      getAccessToken: async () => 'mock-access-token'
    },
    database: {
      from: table => ({
        select: () => makeQuery(table, 'select'),
        insert: payload => makeQuery(table, 'insert', payload),
        update: payload => makeQuery(table, 'update', payload),
        upsert: (payload, opts) => makeQuery(table, 'upsert', payload, opts),
        delete: () => makeQuery(table, 'delete')
      }),
      rpc: async (name, params) => {
        if (name !== 'bind_coach_by_code') return { data: null, error: { message: 'Unknown rpc' } }
        const profile = db.profiles.find(p => p.owner_id === uid())
        if (!profile || profile.role !== 'member') return { data: { success: false, message: '仅会员可以绑定' }, error: null }
        if (db.member_claims.some(c => c.owner_id === uid())) return { data: { success: false, message: '已绑定教练' }, error: null }
        const code = String(params.p_code || '').trim().toUpperCase()
        const member = db.members.find(m => m.data && m.data.bindCode === code && !m.data.boundOpenid && !db.member_claims.some(c => c.member_id === m.id))
        if (!member) return { data: { success: false, message: '绑定码无效或已被使用' }, error: null }
        db.member_claims.push({ id: `c${seq++}`, owner_id: uid(), member_id: member.id, created_at: new Date().toISOString() })
        member.data = { ...member.data, boundOpenid: uid() }
        return { data: { success: true, member_id: member.id, coach_id: member.owner_id }, error: null }
      }
    },
    storage: {
      sharedPath: (owner, p) => `shared/${owner}/${p}`,
      upload: async (p) => ({ data: { path: p }, error: null }),
      createSignedUrls: async (ids) => ({ data: ids.map(id => ({ path: id, signedUrl: `https://signed.local/${id}` })), error: null })
    }
  }
  return {
    cloud,
    db,
    setIdentity(openid) { currentOpenid = openid }
  }
}

const harness = createHarness()
const uploadRequests = []
let uploadRequestShouldFail = false
const wx = {
  getRandomValues(arr) { for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256) },
  login({ success }) { success({ code: 'mock-code-' + harness.db.profiles.length }) },
  getAccountInfoSync() { return { miniProgram: { appId: 'wx312624b5900352fb' } } },
  compressImage({ success }) { success({ tempFilePath: '/tmp/compressed.jpg' }) },
  getFileSystemManager() {
    return {
      readFile({ encoding, success }) {
        success({
          buffer: Buffer.from('mock-image-bytes'),
          data: encoding === 'base64' ? Buffer.from('mock-image-bytes').toString('base64') : undefined
        })
      }
    }
  },
  request(options) {
    uploadRequests.push(options)
    if (uploadRequestShouldFail) return options.fail && options.fail({ errMsg: 'request:fail simulated network error' })
    if (!/^https:\/\/mp-api\.app\.workbuddy\.host\/\.cloud\/storage\/object\/runtime\/shared\//.test(options.url)) {
      return options.fail && options.fail({ errMsg: 'unexpected upload url: ' + options.url })
    }
    if (!Buffer.isBuffer(options.data) && !(options.data instanceof ArrayBuffer)) {
      return options.fail && options.fail({ errMsg: 'upload body must be binary' })
    }
    if (!options.header.Authorization || !options.header['x-wb-webapp-access-key']) {
      return options.fail && options.fail({ errMsg: 'missing auth headers' })
    }
    return options.success && options.success({ statusCode: 200, data: '{}', header: {} })
  },
  showToast() {},
  showLoading() {},
  hideLoading() {},
  showModal({ success }) { success({ confirm: true }) },
  getStorageSync() { return '' },
  setStorageSync() {}
}

global.wx = wx

const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '@tencent-ai/workbuddy-cloud-sdk/miniprogram') {
    return { createMiniProgramWorkBuddyCloud: () => harness.cloud }
  }
  if (request === './workbuddy-cloud-diagnostics') return { createDiagnosticWx: w => w }
  if (request === './exercise-seed') return []
  return originalLoad.apply(this, arguments)
}
const { api, uploadFile, resolveImageUrl } = require(CLOUD_JS)
Module._load = originalLoad

const COACH = 'coach_wx_001'
const MEMBER = 'member_wx_001'
const OUTSIDER = 'outsider_wx_002'

const results = []
async function run(label, fn) {
  try {
    await fn()
    results.push({ label, ok: true })
    console.log('  PASS  ' + label)
  } catch (err) {
    results.push({ label, ok: false, err: err.message })
    console.log('  FAIL  ' + label + ' -> ' + err.message)
  }
}

async function main() {
  const S = {}
  console.log('\n=== A. 身份注册与教练建档 ===')
  await run('A0 管理员预置已开通教练账号', async () => {
    harness.db.profiles.push({
      owner_id: COACH, role: 'coach',
      data: { nickName: '王教练', status: 'active', isAdmin: true },
      updated_at: new Date().toISOString()
    })
  })
  await run('A1 教练不能自助注册，必须走邀请码或审核', async () => {
    harness.setIdentity(COACH)
    let msg = ''
    try { await api.login({ action: 'register', role: 'coach', nickName: '王教练' }) } catch (e) { msg = e.message }
    assert.match(msg, /申请成为教练/)
    const r = await api.login()
    assert.strictEqual(r.role, 'coach')
    assert.strictEqual(r.status, 'active')
  })
  await run('A2 会员注册为 member', async () => {
    harness.setIdentity(MEMBER)
    const r = await api.login({ action: 'register', role: 'member', nickName: '小李' })
    assert.strictEqual(r.role, 'member')
  })
  await run('A3 教练新增会员并生成 8 位非重复绑定码', async () => {
    harness.setIdentity(COACH)
    const m = await api.saveMember({ name: '小李', gender: '男', age: 28 })
    S.memberId = m._id
    S.bindCode = m.bindCode
    assert.match(S.bindCode, /^[A-Z2-9]{8}$/)
    assert.ok(!/^([A-Z2-9])\1{7}$/.test(S.bindCode), '绑定码全重复: ' + S.bindCode)
  })
  await run('A4 教练会员列表可读到绑定码', async () => {
    const list = await api.listMembers()
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].bindCode, S.bindCode)
  })

  console.log('\n=== B. 会员绑定教练 ===')
  await run('B1 会员初始未绑定', async () => {
    harness.setIdentity(MEMBER)
    const s = await api.bindingStatus()
    assert.strictEqual(s.bound, false)
  })
  await run('B2 错误绑定码被拒绝', async () => {
    let threw = false
    try { await api.bindCoach('ZZZZZZZZ') } catch (e) { threw = true }
    assert.ok(threw, '错误绑定码应失败')
  })
  await run('B3 会员用正确绑定码绑定成功', async () => {
    const r = await api.bindCoach(S.bindCode)
    assert.strictEqual(r.success, true)
    assert.strictEqual(r.memberId, S.memberId)
    assert.strictEqual(r.coachId, COACH)
  })
  await run('B4 会员绑定状态回读为已绑定', async () => {
    const s = await api.bindingStatus()
    assert.strictEqual(s.bound, true)
    assert.strictEqual(s.memberId, S.memberId)
  })
  await run('B5 重复绑定被拒绝', async () => {
    let threw = false
    try { await api.bindCoach(S.bindCode) } catch (e) { threw = true }
    assert.ok(threw, '已绑定应拒绝重复绑定')
  })
  await run('B6 教练端可见绑定关系', async () => {
    harness.setIdentity(COACH)
    const list = await api.feishu({ action: 'listBindings' })
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].wxOpenid, MEMBER)
  })

  console.log('\n=== C. 体测单提交 -> 教练审核/录入 -> 会员身体数据回读 ===')
  await run('C0 会员图片压缩为非空内嵌 data URL（避免 0 字节空文件）', async () => {
    harness.setIdentity(MEMBER)
    const url = await uploadFile('assessment-uploads/body-test.png', '/tmp/body-test.png')
    assert.ok(url.startsWith('data:image/'))
    assert.ok(url.split(',')[1].length >= 16)
    assert.strictEqual(uploadRequests.length, 0, '不应再走会产生 0 字节文件的二进制上传')
    S.uploadFileId = url
  })
  await run('C0b 内嵌图片无需云端签名链接', async () => {
    harness.setIdentity(MEMBER)
    const url = await uploadFile('assessment-uploads/fallback.png', '/tmp/fallback.png')
    assert.ok(url.startsWith('data:image/'))
    const urls = await api.resolveFiles([url])
    assert.deepStrictEqual(urls, {})
  })
  await run('C1 会员上传体测单', async () => {
    harness.setIdentity(MEMBER)
    S.upload = await api.assessmentUploads({
      action: 'create', fileID: S.uploadFileId, memberName: '小李',
      testDate: '2026-12-24', note: 'InBody 单', size: 1024
    })
    assert.strictEqual(S.upload.status, 'pending')
    assert.strictEqual(S.upload.memberId, S.memberId)
  })
  await run('C2 教练首页待处理体测数=1', async () => {
    harness.setIdentity(COACH)
    const d = await api.dashboard()
    assert.strictEqual(d.pendingAssessments, 1)
  })
  await run('C3 教练收件箱回读图片/会员/日期完整', async () => {
    const list = await api.assessmentUploads({ action: 'listCoach', pageSize: 50 })
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].fileID, S.uploadFileId)
    assert.strictEqual(list[0].memberName, '小李')
    assert.strictEqual(list[0].testDate, '2026-12-24')
    assert.strictEqual(list[0].memberId, S.memberId)
    assert.strictEqual(list[0].uploaderName, '小李', '提交人姓名缺失')
    S.uploadId = list[0]._id
  })
  await run('C3b 按会员查询最新上传体测单并解析图片', async () => {
    harness.setIdentity(COACH)
    const list = await api.assessmentUploads({ action: 'listByMember', memberId: S.memberId })
    assert.strictEqual(list.length, 1)
    const url = await resolveImageUrl(list[0].fileID)
    assert.ok(String(url).startsWith('data:image/'))
  })
  await run('C4 教练端可直接回读内嵌体测单图片', async () => {
    const list = await api.assessmentUploads({ action: 'listCoach' })
    assert.ok(String(list[0].fileID).startsWith('data:image/'))
    const urls = await api.resolveFiles([S.uploadFileId])
    assert.deepStrictEqual(urls, {})
  })
  await run('C5 教练标记已查看并写查看意见', async () => {
    const r = await api.assessmentUploads({ action: 'review', id: S.uploadId, status: 'reviewed', reviewNote: '收到，马上录入数值' })
    assert.strictEqual(r.status, 'reviewed')
    assert.strictEqual(r.reviewNote, '收到，马上录入数值')
  })
  await run('C6 审核后教练收件箱原字段不丢失', async () => {
    const list = await api.assessmentUploads({ action: 'listCoach' })
    const row = list.find(x => x._id === S.uploadId)
    assert.strictEqual(row.fileID, S.uploadFileId, 'fileID 丢失')
    assert.strictEqual(row.memberName, '小李', 'memberName 丢失')
    assert.strictEqual(row.testDate, '2026-12-24', 'testDate 丢失')
    assert.strictEqual(row.note, 'InBody 单', 'note 丢失')
    assert.strictEqual(row.memberId, S.memberId, 'memberId 丢失')
  })
  await run('C7 会员回读体测单能看到教练查看意见', async () => {
    harness.setIdentity(MEMBER)
    const list = await api.assessmentUploads({ action: 'listMine' })
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].reviewNote, '收到，马上录入数值')
    assert.strictEqual(list[0].fileID, S.uploadFileId)
  })
  await run('C8 教练录入体测数值并给反馈', async () => {
    harness.setIdentity(COACH)
    S.assessment = await api.assessments({
      action: 'create', memberId: S.memberId, date: '2026-12-24',
      height: 175, weight: 70, bodyFatRate: 22.1, skeletalMuscle: 30.2, bmi: 22.9,
      coachFeedback: '体脂下降，继续保持力量训练'
    })
    assert.strictEqual(S.assessment.memberId, S.memberId)
  })
  await run('C9 会员身体数据页回读体测数值与反馈', async () => {
    harness.setIdentity(MEMBER)
    const list = await api.bodyData()
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].weight, 70)
    assert.strictEqual(list[0].coachFeedback, '体脂下降，继续保持力量训练')
  })
  await run('C10 会员首页最新数据与教练审核意见回读', async () => {
    const d = await api.dashboard()
    assert.strictEqual(d.latestAssessment.weight, 70)
    assert.strictEqual(d.latestAssessment.coachFeedback, '体脂下降，继续保持力量训练')
    assert.strictEqual(d.feedback.coachFeedback, '体脂下降，继续保持力量训练')
  })
  await run('C11 教练会员列表体测次数与最新体重更新', async () => {
    harness.setIdentity(COACH)
    const list = await api.listMembers()
    assert.strictEqual(list[0].testCount, 1)
    assert.strictEqual(list[0].latestWeight, 70)
  })
  await run('C12 教练把体测单恢复为待查看', async () => {
    const r = await api.assessmentUploads({ action: 'review', id: S.uploadId, status: 'pending', reviewNote: '' })
    assert.strictEqual(r.status, 'pending', '恢复待查看未生效')
    const d = await api.dashboard()
    assert.strictEqual(d.pendingAssessments, 1)
    await api.assessmentUploads({ action: 'review', id: S.uploadId, status: 'reviewed', reviewNote: '收到，马上录入数值' })
  })

  console.log('\n=== D. 饮食打卡 -> 教练点评 -> 会员回读 ===')
  await run('D1 会员提交饮食打卡', async () => {
    harness.setIdentity(MEMBER)
    S.diet = await api.dietCheckins({
      action: 'create', meal: '午餐', content: '鸡胸肉 + 糙米', adherence: 'good', fileID: 'file-diet-1'
    })
    assert.strictEqual(S.diet.meal, '午餐')
  })
  await run('D2 教练首页待点评饮食=1', async () => {
    harness.setIdentity(COACH)
    const d = await api.dashboard()
    assert.strictEqual(d.pendingDiet, 1)
  })
  await run('D3 教练饮食收件箱回读内容完整', async () => {
    const list = await api.dietCheckins({ action: 'listCoach', limit: 50 })
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].content, '鸡胸肉 + 糙米')
    assert.strictEqual(list[0].fileID, 'file-diet-1')
    assert.strictEqual(list[0].memberName, '小李', '教练饮食收件箱会员名为空')
    S.dietId = list[0]._id
  })
  await run('D4 教练保存饮食点评', async () => {
    const r = await api.dietCheckins({ action: 'review', id: S.dietId, reviewNote: '蛋白质不错，蔬菜偏少' })
    assert.strictEqual(r.reviewed, true)
  })
  await run('D5 教练端点评后原打卡内容不丢失', async () => {
    const list = await api.dietCheckins({ action: 'listCoach' })
    const row = list.find(x => x._id === S.dietId)
    assert.strictEqual(row.meal, '午餐', 'meal 丢失')
    assert.strictEqual(row.content, '鸡胸肉 + 糙米', 'content 丢失')
    assert.strictEqual(row.fileID, 'file-diet-1', 'fileID 丢失')
    assert.strictEqual(row.date, S.diet.date, 'date 丢失')
  })
  await run('D6 会员饮食打卡页回读点评与原内容', async () => {
    harness.setIdentity(MEMBER)
    const list = await api.dietCheckins({ action: 'listMine', limit: 30 })
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].reviewNote, '蛋白质不错，蔬菜偏少')
    assert.strictEqual(list[0].content, '鸡胸肉 + 糙米', '原内容丢失')
    assert.strictEqual(list[0].fileID, 'file-diet-1', '原图片丢失')
  })
  await run('D7 会员饮食统计与首页最新反馈回读', async () => {
    const s = await api.dietCheckins({ action: 'summary' })
    assert.strictEqual(s.total, 1)
    assert.strictEqual(s.todayCount, 1)
    assert.strictEqual(s.today, 1, '饮食页今日餐次统计字段缺失')
    assert.strictEqual(s.week, 1, '饮食页本周打卡统计字段缺失')
    const d = await api.dashboard()
    assert.strictEqual(d.feedback.reviewNote, '蛋白质不错，蔬菜偏少')
  })

  console.log('\n=== E. 训练记录 -> 教练点评 -> 会员回读 ===')
  await run('E1 会员提交训练记录', async () => {
    S.log = await api.saveLog({ action: 'saveWorkout', workoutName: '上肢力量', duration: 45, feedback: '状态不错' })
    assert.ok(S.log.logId)
    S.logId = S.log.logId
  })
  await run('E2 教练首页待点评训练=1', async () => {
    harness.setIdentity(COACH)
    const d = await api.dashboard()
    assert.strictEqual(d.pendingLogs, 1)
  })
  await run('E3 教练训练记录回读完整', async () => {
    const list = await api.saveLog({ action: 'listCoach', limit: 100 })
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].workoutName, '上肢力量')
    assert.strictEqual(list[0].duration, 45)
    S.logRecordId = list[0]._id
  })
  await run('E4 教练保存训练点评', async () => {
    const r = await api.saveLog({ action: 'review', id: S.logRecordId, reviewNote: '强度可以再加一点' })
    assert.strictEqual(r.reviewed, true)
  })
  await run('E5 教练端点评后训练原字段不丢失', async () => {
    const list = await api.saveLog({ action: 'listCoach' })
    const row = list.find(x => x._id === S.logRecordId)
    assert.strictEqual(row.workoutName, '上肢力量', 'workoutName 丢失')
    assert.strictEqual(row.duration, 45, 'duration 丢失')
    assert.strictEqual(row.feedback, '状态不错', 'feedback 丢失')
  })
  await run('E6 会员训练数据页回读点评与原内容', async () => {
    harness.setIdentity(MEMBER)
    const list = await api.saveLog({ action: 'list', limit: 100 })
    const row = list.find(x => x._id === S.logRecordId)
    assert.strictEqual(row.reviewNote, '强度可以再加一点')
    assert.strictEqual(row.workoutName, '上肢力量', 'workoutName 丢失')
    assert.strictEqual(row.duration, 45, 'duration 丢失')
    const stats = await api.saveLog({ action: 'dashboard' })
    assert.ok(stats.totalLogs >= 1)
  })
  await run('E7 教练首页断更统计按会员 ID 正确识别活跃会员', async () => {
    harness.setIdentity(COACH)
    const d = await api.dashboard()
    assert.strictEqual(d.inactiveMembers, 0, '有训练记录仍被判为断更')
  })

  console.log('\n=== F. 计划创建 -> 会员查看/打卡 -> 教练调整 ===')
  await run('F1 教练创建计划先进入草稿箱，会员端看不到', async () => {
    harness.setIdentity(COACH)
    S.plan = await api.createPlan({
      memberId: S.memberId, name: '第1周计划',
      exercises: [{ exerciseId: 'ex-1', name: '深蹲', sets: 3, reps: '12' }]
    })
    assert.strictEqual(S.plan.status, 'draft', '新建计划未进入草稿箱')
    assert.strictEqual(S.plan.days[0].exercises[0].name, '深蹲')
    harness.setIdentity(MEMBER)
    const today = await api.getPlan({ action: 'today' })
    assert.strictEqual(today, null, '草稿不应出现在会员今日训练')
    const activeList = await api.getPlan({ status: 'active' })
    assert.strictEqual(activeList.length, 0, '草稿不应出现在会员进行中列表')
    harness.setIdentity(COACH)
    const published = await api.createPlan({ action: 'publish', planId: S.plan._id })
    assert.strictEqual(published.status, 'active')
  })
  await run('F2 会员今日训练回读计划', async () => {
    harness.setIdentity(MEMBER)
    const today = await api.getPlan({ action: 'today' })
    assert.ok(today && today.plan)
    assert.strictEqual(today.plan.name, '第1周计划')
    const detail = await api.getPlan({ action: 'detail', planId: S.plan._id })
    assert.strictEqual(detail.days[0].exercises.length, 1)
  })
  await run('F3 会员训练打卡写入训练记录', async () => {
    const before = await api.saveLog({ action: 'list' })
    await api.saveLog({ action: 'toggleExercise', planId: S.plan._id, exerciseId: 'ex-1', completed: true })
    const after = await api.saveLog({ action: 'list' })
    assert.strictEqual(after.length, before.length + 1)
  })
  await run('F4 教练编辑计划保留动作', async () => {
    harness.setIdentity(COACH)
    const updated = await api.createPlan({
      action: 'update', planId: S.plan._id, name: '第1周计划（调整）',
      exercises: [{ exerciseId: 'ex-1', name: '深蹲', sets: 4, reps: '10' }]
    })
    assert.strictEqual(updated.name, '第1周计划（调整）')
    assert.strictEqual(updated.days[0].exercises[0].sets, 4)
  })
  await run('F5 教练发布新计划后旧计划归档但内容保留', async () => {
    const p2 = await api.createPlan({
      memberId: S.memberId, name: '第2周计划',
      exercises: [{ exerciseId: 'ex-2', name: '卧推', sets: 3, reps: '10' }]
    })
    assert.strictEqual(p2.status, 'draft', '未发布的新计划不应直接生效')
    const before = await api.getPlan({ memberId: S.memberId })
    assert.strictEqual(before.find(x => x._id === S.plan._id).status, 'active', '新草稿不应归档旧进行中计划')
    await api.createPlan({ action: 'publish', planId: p2._id })
    const plans = await api.getPlan({ memberId: S.memberId })
    const old = plans.find(x => x._id === S.plan._id)
    assert.strictEqual(old.status, 'archived', '旧计划未归档')
    assert.strictEqual(old.days[0].exercises[0].name, '深蹲', '旧计划内容被清空')
    assert.strictEqual(plans.find(x => x._id === p2._id).status, 'active')
  })
  await run('F6 会员首页指向最新有效计划', async () => {
    harness.setIdentity(MEMBER)
    const d = await api.dashboard()
    assert.strictEqual(d.plan.name, '第2周计划')
  })
  await run('F7 自由创建动作计划（不依赖动作库）并双端回读', async () => {
    harness.setIdentity(COACH)
    const custom = await api.createPlan({
      memberId: S.memberId, name: '居家自主训练',
      exercises: [
        { exerciseId: 'custom-1', name: '居家深蹲', sets: 3, reps: '15', rest: 60, weight: '自重', notes: '徒手', custom: true },
        { exerciseId: 'custom-2', name: '哑铃划船', sets: 4, reps: '10', rest: 45, weight: '12kg / 8RM', notes: '在家完成', custom: true }
      ]
    })
    assert.strictEqual(custom.days[0].exercises.length, 2)
    assert.strictEqual(custom.days[0].exercises[0].name, '居家深蹲')
    assert.strictEqual(custom.days[0].exercises[1].reps, '10')
    assert.strictEqual(custom.days[0].exercises[0].weight, '自重')
    assert.strictEqual(custom.days[0].exercises[1].weight, '12kg / 8RM')
    await api.createPlan({ action: 'publish', planId: custom._id })
    harness.setIdentity(MEMBER)
    const detail = await api.getPlan({ action: 'detail', planId: custom._id })
    assert.strictEqual(detail.days[0].exercises[1].name, '哑铃划船')
    assert.strictEqual(detail.days[0].exercises[1].weight, '12kg / 8RM')
  })
  await run('F8 更新计划时保留动作重量 / RM 字段', async () => {
    harness.setIdentity(COACH)
    const custom = await api.createPlan({
      memberId: S.memberId, name: '力量进阶',
      exercises: [{ exerciseId: 'custom-w', name: '杠铃卧推', sets: 4, reps: '8', rest: 90, weight: '60kg / 5RM' }]
    })
    const updated = await api.createPlan({
      action: 'update', planId: custom._id,
      exercises: [{ exerciseId: 'custom-w', name: '杠铃卧推', sets: 5, reps: '6', rest: 120, weight: '65kg / 3RM' }]
    })
    assert.strictEqual(updated.exercises[0].weight, '65kg / 3RM')
  })
  await run('F9 会员不能发布计划草稿', async () => {
    harness.setIdentity(COACH)
    const draft = await api.createPlan({
      memberId: S.memberId, name: '待审核计划',
      exercises: [{ exerciseId: 'custom-a', name: '慢跑', sets: 1, reps: '20分钟' }]
    })
    harness.setIdentity(MEMBER)
    let msg = ''
    try { await api.createPlan({ action: 'publish', planId: draft._id }) } catch (e) { msg = e.message }
    assert.match(msg, /仅教练/)
    harness.setIdentity(COACH)
    const plans = await api.getPlan({ memberId: S.memberId })
    assert.strictEqual(plans.find(x => x._id === draft._id).status, 'draft')
  })

  console.log('\n=== J. 会员睡眠记录 ===')
  await run('J1 跨天自动计算睡眠时长（23:30→07:00 = 450 分钟）', async () => {
    harness.setIdentity(MEMBER)
    const res = await api.sleep({ action: 'create', bedTime: '23:30', wakeTime: '07:00', quality: 8, note: '睡得还行', date: '2026-12-23' })
    const rec = res.record
    assert.strictEqual(rec.durationMinutes, 450)
    assert.strictEqual(rec.quality, 8)
    S.sleepId = rec._id
  })
  await run('J2 非跨天同样自动计算时长（13:00→14:20 = 80 分钟）', async () => {
    harness.setIdentity(MEMBER)
    const res = await api.sleep({ action: 'create', bedTime: '13:00', wakeTime: '14:20', quality: 6, date: '2026-12-22' })
    assert.strictEqual(res.record.durationMinutes, 80)
  })
  await run('J3 睡眠质量自评必须在 1~10 分之间', async () => {
    harness.setIdentity(MEMBER)
    let msg = ''
    try { await api.sleep({ action: 'create', bedTime: '23:00', wakeTime: '07:00', quality: 0 }) } catch (e) { msg = e.message }
    assert.match(msg, /1~10/)
    msg = ''
    try { await api.sleep({ action: 'create', bedTime: '23:00', wakeTime: '07:00', quality: 11 }) } catch (e) { msg = e.message }
    assert.match(msg, /1~10/)
  })
  await run('J4 入睡与醒来时间相同会被拦截', async () => {
    harness.setIdentity(MEMBER)
    let msg = ''
    try { await api.sleep({ action: 'create', bedTime: '23:00', wakeTime: '23:00', quality: 7 }) } catch (e) { msg = e.message }
    assert.match(msg, /不能相同/)
  })
  await run('J5 会员可回读睡眠列表与平均摘要', async () => {
    harness.setIdentity(MEMBER)
    const list = await api.sleep({ action: 'list' })
    assert.ok(list.length >= 2)
    const summary = await api.sleep({ action: 'summary' })
    assert.strictEqual(summary.count, list.length)
    assert.ok(summary.latest)
    assert.ok(summary.avgDuration > 0)
    assert.ok(summary.avgQuality > 0)
  })
  await run('J6 会员首页 dashboard 返回睡眠摘要', async () => {
    harness.setIdentity(MEMBER)
    const d = await api.dashboard()
    assert.ok(d.sleep && d.sleep.latest)
    assert.strictEqual(d.sleep.latest.durationMinutes, 450)
    assert.strictEqual(d.sleep.latest.quality, 8)
    assert.ok(d.sleep.avgDuration > 0)
    assert.ok(d.sleep.avgQuality > 0)
  })
  await run('J7 会员可删除自己的睡眠记录', async () => {
    harness.setIdentity(MEMBER)
    const before = await api.sleep({ action: 'list' })
    await api.sleep({ action: 'delete', id: S.sleepId })
    const after = await api.sleep({ action: 'list' })
    assert.strictEqual(after.length, before.length - 1)
    assert.ok(!after.some(x => x._id === S.sleepId))
  })
  await run('J8 第三方看不到该会员的睡眠记录', async () => {
    harness.setIdentity(OUTSIDER)
    const list = await api.sleep({ action: 'list' })
    assert.strictEqual(list.length, 0)
  })
  await run('J9 首页有睡眠入口且睡眠页支持自动时长与 1~10 自评', async () => {
    const fs = require('fs')
    const indexWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'index', 'index.wxml'), 'utf8')
    const indexJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'index', 'index.js'), 'utf8')
    const sleepJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'sleep', 'sleep.js'), 'utf8')
    const sleepWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'sleep', 'sleep.wxml'), 'utf8')
    const appJson = fs.readFileSync(path.join(ROOT, 'miniprogram', 'app.json'), 'utf8')
    assert.match(appJson, /pages\/sleep\/sleep/)
    assert.match(indexWxml, /睡眠情况/)
    assert.match(indexJs, /onSleepTap/)
    assert.match(sleepWxml, /qualityScores/)
    assert.match(sleepWxml, /durationText/)
    assert.match(sleepJs, /calcMinutes/)
  })
  await run('J10 教练可查看会员睡眠摘要与明细', async () => {
    harness.setIdentity(COACH)
    const data = await api.sleep({ action: 'coachMember', memberId: S.memberId })
    assert.ok(data.count >= 1)
    assert.ok(data.records && data.records.length === data.count)
    assert.ok(data.latest && data.latest.durationMinutes > 0)
    assert.ok(data.avgQuality > 0)
  })
  await run('J11 会员/第三方不能调用教练睡眠查看接口', async () => {
    for (const who of [MEMBER, OUTSIDER]) {
      harness.setIdentity(who)
      let msg = ''
      try { await api.sleep({ action: 'coachMember', memberId: S.memberId }) } catch (e) { msg = e.message }
      assert.match(msg, /仅教练/)
    }
  })

  console.log('\n=== G. 误传撤销与记录删除 ===')
  await run('G1 会员删除误传的饮食打卡，教练端同步消失', async () => {
    harness.setIdentity(MEMBER)
    const before = await api.dietCheckins({ action: 'summary' })
    const created = await api.dietCheckins({ action: 'create', meal: '加餐', content: '误传的照片', fileID: 'data:image/jpeg;base64,AAAA', date: '2026-12-24' })
    harness.setIdentity(COACH)
    let coachList = await api.dietCheckins({ action: 'listCoach' })
    assert.ok(coachList.some(r => r._id === created._id))
    harness.setIdentity(MEMBER)
    await api.dietCheckins({ action: 'delete', id: created._id })
    const after = await api.dietCheckins({ action: 'summary' })
    assert.strictEqual(after.total, before.total)
    harness.setIdentity(COACH)
    coachList = await api.dietCheckins({ action: 'listCoach' })
    assert.ok(!coachList.some(r => r._id === created._id))
  })
  await run('G2 会员删除误传的体测单，双端同步消失', async () => {
    harness.setIdentity(MEMBER)
    const created = await api.assessmentUploads({ action: 'create', fileID: 'data:image/jpeg;base64,BBBB', memberName: '小李', testDate: '2026-12-24' })
    harness.setIdentity(COACH)
    let coachList = await api.assessmentUploads({ action: 'listCoach' })
    assert.ok(coachList.some(r => r._id === created._id))
    harness.setIdentity(MEMBER)
    await api.assessmentUploads({ action: 'delete', id: created._id })
    const mine = await api.assessmentUploads({ action: 'listMine' })
    assert.ok(!mine.some(r => r._id === created._id))
    harness.setIdentity(COACH)
    coachList = await api.assessmentUploads({ action: 'listCoach' })
    assert.ok(!coachList.some(r => r._id === created._id))
  })
  await run('G3 第三方不能删除会员的饮食记录', async () => {
    harness.setIdentity(MEMBER)
    const created = await api.dietCheckins({ action: 'create', meal: '晚餐', content: '受保护记录' })
    harness.setIdentity(OUTSIDER)
    let message = ''
    try { await api.dietCheckins({ action: 'delete', id: created._id }) } catch (e) { message = e.message }
    assert.match(message, /不存在或无权/)
    harness.setIdentity(COACH)
    const list = await api.dietCheckins({ action: 'listCoach' })
    assert.ok(list.some(r => r._id === created._id))
  })

  console.log('\n=== H. 解绑与数据权限隔离 ===')
  await run('H1 第三方微信看不到该会员的饮食/训练/体测', async () => {
    harness.setIdentity(OUTSIDER)
    const diet = await api.dietCheckins({ action: 'listMine' })
    const log = await api.saveLog({ action: 'list' })
    const body = await api.bodyData()
    assert.strictEqual(diet.length, 0)
    assert.strictEqual(log.length, 0)
    assert.strictEqual(body.length, 0)
  })
  await run('H2 会员解绑后状态变为未绑定', async () => {
    harness.setIdentity(MEMBER)
    await api.unbindCoach()
    const s = await api.bindingStatus()
    assert.strictEqual(s.bound, false)
  })
  await run('H3 解绑后不能再提交饮食打卡', async () => {
    let msg = ''
    try { await api.dietCheckins({ action: 'create', meal: '晚餐', content: '测试' }) } catch (e) { msg = e.message }
    assert.match(msg, /绑定教练/)
  })
  await run('H4 解绑后不能再上传体测单', async () => {
    let msg = ''
    try { await api.assessmentUploads({ action: 'create', fileID: 'x', memberName: '小李', testDate: '2026-12-24' }) } catch (e) { msg = e.message }
    assert.match(msg, /绑定教练/)
  })

  console.log('\n=== I. 选图字段与上传反馈回归检查 ===')
  const fs = require('fs')
  for (const page of ['assessment-upload/assessment-upload.js', 'diet-checkin/diet-checkin.js', 'assessment-edit/assessment-edit.js']) {
    await run(`I ${page} 使用 wx.chooseMedia 的 tempFilePath`, async () => {
      const source = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', page), 'utf8')
      assert.match(source, /tempFilePath/)
      assert.doesNotMatch(source, /=\s*file\.path\b/)
    })
  }
  await run('I 上传页提交后保留成功状态与查看入口', async () => {
    const source = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'assessment-upload', 'assessment-upload.js'), 'utf8')
    assert.match(source, /submitted:\s*true/)
    assert.match(source, /goToList/)
    assert.match(source, /withTimeout/)
  })
  await run('I 饮食打卡与体测单均提供撤销/删除入口', async () => {
    const dietJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'diet-checkin', 'diet-checkin.js'), 'utf8')
    const dietWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'diet-checkin', 'diet-checkin.wxml'), 'utf8')
    const inboxWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'assessment-inbox', 'assessment-inbox.wxml'), 'utf8')
    assert.match(dietJs, /removePhoto/)
    assert.match(dietJs, /action:\s*'delete'/)
    assert.match(dietWxml, /移除照片/)
    assert.match(dietWxml, /onDeleteRecord/)
    assert.match(inboxWxml, /onDelete/)
  })
  await run('I 饮食打卡双端均支持内嵌图片直接回显', async () => {
    for (const page of ['diet-checkin/diet-checkin.js', 'diet-inbox/diet-inbox.js']) {
      const source = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', page), 'utf8')
      assert.match(source, /startsWith\('data:'\)/, page)
    }
  })
  await run('I 计划编辑页支持自定义动作且动作库非必需', async () => {
    const js = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan-edit', 'plan-edit.js'), 'utf8')
    const wxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan-edit', 'plan-edit.wxml'), 'utf8')
    assert.match(js, /onAddCustomExercise/)
    assert.match(js, /从动作库选择/)
    assert.match(wxml, /data-field="name"/)
    assert.match(wxml, /自定义/)
  })
  await run('I 体测单已查看状态使用灰蓝区分待查看', async () => {
    const wxss = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'assessment-inbox', 'assessment-inbox.wxss'), 'utf8')
    assert.match(wxss, /\.status\.reviewed/)
    assert.doesNotMatch(wxss, /\.status\.reviewed\s*\{[^}]*#008A55/)
  })
  await run('I 计划页与体测录入页均可直接查看会员上传原图且计划不强制体测', async () => {
    const planJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan-edit', 'plan-edit.js'), 'utf8')
    const planWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan-edit', 'plan-edit.wxml'), 'utf8')
    const editWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'assessment-edit', 'assessment-edit.wxml'), 'utf8')
    assert.match(planJs, /loadLatestUpload/)
    assert.match(planWxml, /会员上传的体测单/)
    assert.match(planWxml, /不影响保存计划/)
    assert.match(editWxml, /会员已上传的体测单/)
  })
  await run('I 草稿箱归教练端，审核发布后才下发会员', async () => {
    const editJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan-edit', 'plan-edit.js'), 'utf8')
    const planJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan', 'plan.js'), 'utf8')
    const planWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan', 'plan.wxml'), 'utf8')
    assert.match(editJs, /status:\s*'draft'/)
    assert.match(editJs, /已保存到草稿箱/)
    assert.doesNotMatch(editJs, /status:\s*'active'/)
    assert.match(planJs, /action:\s*'publish'/)
    assert.match(planJs, /COACH_TABS/)
    assert.match(planJs, /MEMBER_TABS/)
    assert.match(planWxml, /审核发布/)
    assert.match(planWxml, /日常计划草稿为空/)
    const coachWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'coach', 'coach.wxml'), 'utf8')
    const profileJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'profile', 'profile.js'), 'utf8')
    assert.match(coachWxml, /日常计划草稿/)
    assert.doesNotMatch(profileJs, /switchTab\(\{ url: '\/pages\/plan\/plan'/)
  })
  await run('I 动作编辑卡片支持重量 / RM 且双端展示', async () => {
    const planEditWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan-edit', 'plan-edit.wxml'), 'utf8')
    const planEditJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan-edit', 'plan-edit.js'), 'utf8')
    const cloudJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'utils', 'cloud.js'), 'utf8')
    const planJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan', 'plan.js'), 'utf8')
    const cardWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'components', 'exercise-card', 'exercise-card.wxml'), 'utf8')
    assert.match(planEditWxml, /重量 \/ RM/)
    assert.match(planEditWxml, /data-field="weight"/)
    assert.match(planEditJs, /weight:\s*ex\.weight/)
    assert.match(cloudJs, /weight:\s*ex\.weight/)
    assert.match(planJs, /ex\.weight \|\| ex\.rm/)
    assert.match(cardWxml, /exercise\.weight \|\| exercise\.rm/)
  })

  console.log('\n=== K. 训练打卡（计划带入 + 自评 + 教练点评）===')
  await run('K1 会员从计划打卡提交名称/时长/1~10 自评，教练端可见', async () => {
    harness.setIdentity(COACH)
    const plan = await api.createPlan({
      memberId: S.memberId, name: '今日全身训练', duration: 45,
      exercises: [{ exerciseId: 'k-1', name: '深蹲', sets: 4, reps: '12', weight: '20kg' }]
    })
    await api.createPlan({ action: 'publish', planId: plan._id })
    harness.setIdentity(MEMBER)
    // G2 解绑过，这里清掉旧占用后用原绑定码重新绑定再打卡
    const memberRow = harness.db.members.find(m => m.id === S.memberId)
    if (memberRow && memberRow.data) memberRow.data.boundOpenid = ''
    await api.bindCoach(S.bindCode)
    await api.saveLog({
      action: 'saveWorkout', planId: plan._id, workoutName: '今日全身训练',
      duration: 45, feedback: '腿部有点酸', rating: 7
    })
    harness.setIdentity(COACH)
    const list = await api.saveLog({ action: 'listCoach', limit: 100 })
    const row = list.find(x => x.workoutName === '今日全身训练' && x.rating === 7)
    assert.ok(row, '教练端未看到带自评的打卡')
    assert.strictEqual(row.planId, plan._id)
    assert.strictEqual(row.duration, 45)
    assert.strictEqual(row.feedback, '腿部有点酸')
    assert.ok(row.memberName, '缺少会员姓名')
    S.workoutLogId = row._id
  })
  await run('K2 教练对训练打卡点评后会员端可回读', async () => {
    harness.setIdentity(COACH)
    await api.saveLog({ action: 'review', id: S.workoutLogId, reviewNote: '下肢量可以，注意拉伸' })
    harness.setIdentity(MEMBER)
    const list = await api.saveLog({ action: 'list', limit: 100 })
    const row = list.find(x => x._id === S.workoutLogId)
    assert.strictEqual(row.reviewNote, '下肢量可以，注意拉伸')
    assert.strictEqual(row.rating, 7)
  })
  await run('K3 训练数据页支持打卡预填、1~10 自评与周几标注', async () => {
    const planJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan', 'plan.js'), 'utf8')
    const planWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'plan', 'plan.wxml'), 'utf8')
    const workoutJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'workout-data', 'workout-data.js'), 'utf8')
    const workoutWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'workout-data', 'workout-data.wxml'), 'utf8')
    assert.match(planWxml, /data-id="\{\{item\._id\}\}" catchtap="onStartWorkout"/)
    assert.match(planWxml, /catchtap="onViewDetail"/)
    assert.match(planJs, /workout-data\/workout-data\?planId=/)
    assert.match(workoutJs, /onLoad\(options = \{\}\)/)
    assert.match(workoutJs, /init\.workoutName = planName/)
    assert.match(workoutJs, /init\.duration = planDuration/)
    assert.match(workoutJs, /formatDateWithWeekday/)
    assert.match(workoutWxml, /ratingScores/)
    assert.match(workoutWxml, /保存训练记录/)
    assert.match(workoutWxml, /教练点评/)
  })
  await run('K4 教练端会员档案页展示睡眠情况', async () => {
    const detailWxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'member-detail', 'member-detail.wxml'), 'utf8')
    const detailJs = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'member-detail', 'member-detail.js'), 'utf8')
    assert.match(detailWxml, /睡眠情况/)
    assert.match(detailWxml, /睡眠/)
    assert.match(detailJs, /action:\s*'coachMember'/)
    assert.match(detailJs, /loadSleep/)
  })

  console.log('\n=== L. 计划完成同步与双端「我的」页 ===')
  await run('L1 会员打卡后计划从进行中同步到已完成（双端一致）', async () => {
    harness.setIdentity(MEMBER)
    const active = await api.getPlan({ status: 'active' })
    assert.strictEqual(active.length, 0, '已完成计划仍留在会员进行中')
    const done = await api.getPlan({ status: 'completed' })
    const target = done.find(p => p.name === '今日全身训练')
    assert.ok(target, '已完成页未出现已打卡计划')
    assert.strictEqual(target.completedByMember, true)
    harness.setIdentity(COACH)
    const coachActive = await api.getPlan({ status: 'active' })
    assert.strictEqual(coachActive.some(p => p.name === '今日全身训练'), false, '教练端进行中未同步移除')
    const coachDone = await api.getPlan({ status: 'completed', includeArchived: true })
    assert.ok(coachDone.some(p => p.name === '今日全身训练' && p.completedByMember), '教练端已完成未同步')
    assert.ok(coachDone.some(p => p.status === 'archived'), '教练端已完成未包含已归档计划')
  })
  await run('L2 会员首页与计划页状态一致，教练工作台统计返回计划数', async () => {
    harness.setIdentity(MEMBER)
    const d = await api.dashboard()
    assert.strictEqual(d.planCompleted, true)
    assert.strictEqual(d.todayCompleted, true)
    assert.strictEqual(d.plan.name, '今日全身训练')
    harness.setIdentity(COACH)
    const c = await api.dashboard()
    assert.strictEqual(c.activePlans, 0)
    assert.ok(c.draftPlans >= 2)
    assert.ok(c.completedPlans >= 1)
    assert.ok(typeof c.pendingTotal === 'number')
  })
  await run('L3 双端「我的」页按身份展示且入口可用', async () => {
    const wxml = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'profile', 'profile.wxml'), 'utf8')
    const js = fs.readFileSync(path.join(ROOT, 'miniprogram', 'pages', 'profile', 'profile.js'), 'utf8')
    assert.match(wxml, /教练工作台/)
    assert.match(wxml, /日常计划草稿箱/)
    assert.match(wxml, /阶段方案/)
    assert.match(wxml, /我的记录/)
    assert.match(wxml, /statusText/)
    assert.match(js, /教练已点评/)
    assert.doesNotMatch(wxml, /消耗\(千卡\)/)
    assert.doesNotMatch(js, /训练记录.*icon.*none/)
    assert.match(js, /workout-data\/workout-data/)
    assert.match(js, /loadCoachStats/)
    assert.match(js, /activePlans/)
  })

  console.log('\n=== M. 昵称头像资料与意见反馈 ===')
  await run('M1 教练/会员可修改昵称与头像并持久化', async () => {
    harness.setIdentity(COACH)
    const res = await api.updateProfile({ nickName: '王教练', avatar: 'data:image/jpeg;base64,AAAA' })
    assert.strictEqual(res.userInfo.nickName, '王教练')
    assert.strictEqual(res.userInfo.avatarUrl, 'data:image/jpeg;base64,AAAA')
    const relogin = await api.login()
    assert.strictEqual(relogin.userInfo.nickName, '王教练')
    assert.strictEqual(relogin.userInfo.avatar, 'data:image/jpeg;base64,AAAA')
    let msg = ''
    harness.setIdentity(MEMBER)
    try { await api.updateProfile({ nickName: '   ' }) } catch (e) { msg = e.message }
    assert.match(msg, /昵称/)
    const memberRes = await api.updateProfile({ nickName: '小马' })
    assert.strictEqual(memberRes.userInfo.nickName, '小马')
  })
  await run('M2 会员提交意见反馈，教练端可收到并看到联系方式', async () => {
    harness.setIdentity(MEMBER)
    const created = await api.feedback({
      action: 'create', type: '功能建议',
      content: '希望首页能看出本周训练完成率', contact: 'wx_marco_123'
    })
    assert.strictEqual(created.content, '希望首页能看出本周训练完成率')
    assert.strictEqual(created.status, 'open')
    assert.ok(created.submitter, '反馈应带提交人称呼')
    harness.setIdentity(COACH)
    const list = await api.feedback({ action: 'list' })
    const got = list.find(item => item._id === created._id)
    assert.ok(got, '教练端应能看到会员反馈')
    assert.strictEqual(got.contact, 'wx_marco_123')
    assert.strictEqual(got.role, 'member')
    const dash = await api.dashboard()
    assert.ok(dash.pendingFeedback >= 1)
  })
  await run('M3 反馈按身份隔离：会员只看自己的，第三方看不到', async () => {
    harness.setIdentity(MEMBER)
    const mine = await api.feedback({ action: 'list' })
    assert.ok(mine.length >= 1)
    assert.ok(mine.every(item => item.role === 'member'))
    harness.setIdentity(OUTSIDER)
    // 另一位已注册会员（未绑定该教练）也看不到别人的反馈
    await api.login({ action: 'register', role: 'member', nickName: '路人甲' })
    const other = await api.feedback({ action: 'list' })
    assert.strictEqual(other.length, 0)
  })
  await run('M4 会员提交教练反馈，教练可标记已处理并回读', async () => {
    harness.setIdentity(COACH)
    await api.feedback({ action: 'create', content: '建议体测收件箱支持按会员筛选', type: '功能建议' })
    const all = await api.feedback({ action: 'list' })
    const coachItem = all.find(item => item.role === 'coach')
    assert.ok(coachItem)
    harness.setIdentity(MEMBER)
    try { await api.feedback({ action: 'resolve', id: coachItem._id }) } catch (e) {
      assert.match(e.message, /仅教练/)
    }
    const target = all.find(item => item.role === 'member' && item.status === 'open')
    harness.setIdentity(COACH)
    const updated = await api.feedback({ action: 'resolve', id: target._id, status: 'resolved' })
    assert.strictEqual(updated.status, 'resolved')
    harness.setIdentity(MEMBER)
    const mine = await api.feedback({ action: 'list' })
    assert.strictEqual(mine.find(item => item._id === target._id).status, 'resolved')
  })
  await run('M5 空反馈内容与超长内容被拦截', async () => {
    harness.setIdentity(MEMBER)
    let msg = ''
    try { await api.feedback({ action: 'create', content: '   ' }) } catch (e) { msg = e.message }
    assert.match(msg, /意见|问题/)
    msg = ''
    try { await api.feedback({ action: 'create', content: 'x'.repeat(501) }) } catch (e) { msg = e.message }
    assert.match(msg, /500/)
  })
  await run('M6 双端反馈入口、编辑资料与问候语回归检查', async () => {
    const read = f => fs.readFileSync(path.join(ROOT, 'miniprogram', f), 'utf8')
    const profileWxml = read('pages/profile/profile.wxml')
    const indexWxml = read('pages/index/index.wxml')
    const indexJs = read('pages/index/index.js')
    const feedbackWxml = read('pages/feedback/feedback.wxml')
    const feedbackJs = read('pages/feedback/feedback.js')
    const editWxml = read('pages/profile-edit/profile-edit.wxml')
    const appJson = JSON.parse(read('app.json'))
    // 我的页两个身份都有意见反馈入口与编辑资料入口
    assert.strictEqual((profileWxml.match(/data-action="feedback"/g) || []).length, 2)
    assert.match(profileWxml, /onEditProfile/)
    assert.match(profileWxml, /displayName/)
    assert.doesNotMatch(indexWxml, /微信用户/)
    assert.doesNotMatch(indexWxml, /教练工作台/)
    assert.match(indexWxml, /greetingName/)
    assert.match(indexJs, /dashboard\.memberName/)
    assert.match(feedbackWxml, /open-type="contact"/)
    assert.match(feedbackWxml, /onToggleStatus/)
    assert.match(feedbackWxml, /onCopyWechat/)
    assert.match(feedbackWxml, /onCallPhone/)
    assert.match(feedbackJs, /SUPPORT_CONTACT/)
    assert.match(editWxml, /open-type="chooseAvatar"/)
    assert.match(editWxml, /type="nickname"/)
    assert.ok(appJson.pages.includes('pages/feedback/feedback'))
    assert.ok(appJson.pages.includes('pages/profile-edit/profile-edit'))
  })

  console.log('\n=== N. AI 草稿门禁与教练预填 ===')
  await run('N1 AI 点评草稿（reviewed=false）不会在会员首页与红点暴露', async () => {
    const draftId = 'ai-draft-diet-' + Date.now()
    harness.db.records.push({
      id: draftId, kind: 'diet', owner_id: COACH, member_id: S.memberId,
      created_at: new Date().toISOString(),
      data: {
        memberId: S.memberId, date: '2026-12-24', meal: '晚餐', content: 'AI 待确认草稿',
        reviewNote: 'AI 建议：明天减少主食', reviewed: false,
        reviewedAt: new Date().toISOString()
      }
    })
    harness.setIdentity(MEMBER)
    const dash = await api.dashboard()
    assert.notStrictEqual(dash.feedback && dash.feedback._id, draftId, 'AI 草稿提前出现在会员首页')
    const notify = await api.notify()
    assert.strictEqual(notify.reviews.some(item => item.id === draftId), false, 'AI 草稿触发会员红点')
    harness.setIdentity(COACH)
    const coachList = await api.dietCheckins({ action: 'listCoach', limit: 100 })
    assert.ok(coachList.some(item => item._id === draftId && item.reviewNote), '教练端应可查看 AI 草稿')
    S.aiDraftId = draftId
  })
  await run('N2 教练确认点评后会员端才可见并产生提醒', async () => {
    harness.setIdentity(COACH)
    await api.dietCheckins({ action: 'review', id: S.aiDraftId, reviewNote: 'AI 建议：明天减少主食' })
    harness.setIdentity(MEMBER)
    const dash = await api.dashboard()
    assert.strictEqual(dash.feedback && dash.feedback._id, S.aiDraftId)
    const notify = await api.notify()
    assert.strictEqual(notify.reviews.some(item => item.id === S.aiDraftId && item.source === 'diet'), true)
  })
  await run('N3 体测单 reviewNote 仅在 status=reviewed 时展示', async () => {
    const draftId = 'ai-draft-upload-' + Date.now()
    harness.db.records.push({
      id: draftId, kind: 'assessment_upload', owner_id: COACH, member_id: S.memberId,
      created_at: new Date().toISOString(),
      data: {
        memberId: S.memberId, testDate: '2026-12-24', status: 'pending',
        reviewNote: 'AI 草稿点评', reviewedAt: new Date().toISOString()
      }
    })
    harness.setIdentity(MEMBER)
    const dash = await api.dashboard()
    assert.notStrictEqual(dash.feedback && dash.feedback._id, draftId, '待查看体测单的草稿点评外泄')
    const notify = await api.notify()
    assert.strictEqual(notify.reviews.some(item => item.id === draftId), false)
    harness.setIdentity(COACH)
    await api.assessmentUploads({ action: 'review', id: draftId, status: 'reviewed', reviewNote: 'AI 草稿点评' })
    harness.setIdentity(MEMBER)
    const dash2 = await api.dashboard()
    assert.strictEqual(dash2.feedback && dash2.feedback._id, draftId)
  })
  await run('N4 会员端点评与体测反馈门禁、教练收件箱预填', async () => {
    const read = f => fs.readFileSync(path.join(ROOT, 'miniprogram', f), 'utf8')
    assert.match(read('pages/diet-checkin/diet-checkin.wxml'), /item\.reviewed && item\.reviewNote/)
    assert.match(read('pages/workout-data/workout-data.wxml'), /item\.reviewed && item\.reviewNote/)
    assert.match(read('pages/assessment-inbox/assessment-inbox.wxml'), /item\.status === 'reviewed' && item\.reviewNote/)
    assert.match(read('pages/body-data/body-data.js'), /latest\.reviewed === true/)
    assert.match(read('pages/metric-detail/metric-detail.js'), /item\.reviewed === true/)
    assert.match(read('pages/profile/profile.js'), /log\.reviewed === true && !!log\.reviewNote/)
    const dietInboxJs = read('pages/diet-inbox/diet-inbox.js')
    const uploadInboxJs = read('pages/assessment-inbox/assessment-inbox.js')
    const workoutJs = read('pages/workout-data/workout-data.js')
    assert.match(dietInboxJs, /reviewNote: item\.reviewNote \|\| ''/)
    assert.match(uploadInboxJs, /reviewNote: item\.reviewNote \|\| ''/)
    assert.match(workoutJs, /reviewNote: item\.reviewNote \|\| ''/)
    assert.doesNotMatch(dietInboxJs, /reviewId: e\.currentTarget\.dataset\.id, reviewNote: ''/)
    assert.doesNotMatch(uploadInboxJs, /reviewId: id, reviewNote: ''/)
  })
  await run('N5 选图隐私协议报错转中文提示且取消不弹窗', async () => {
    const media = require(path.join(ROOT, 'miniprogram/utils/media.js'))
    assert.strictEqual(media.isMediaCancel({ errMsg: 'chooseMedia:fail cancel' }), true)
    assert.strictEqual(media.isMediaCancel({ errMsg: 'chooseMedia:fail api scope is not declared in the privacy agreement', errno: 112 }), false)
    const text = media.mediaErrorText({ errMsg: 'chooseMedia:fail api scope is not declared in the privacy agreement', errno: 112 })
    assert.match(text, /收集你选中的照片或视频信息/)
    assert.match(text, /微信公众平台/)
    assert.match(media.mediaErrorText({ errMsg: 'chooseMedia:fail appid privacy api banned' }), /隐私接口权限/)
    const read = f => fs.readFileSync(path.join(ROOT, 'miniprogram', f), 'utf8')
    assert.match(read('pages/diet-checkin/diet-checkin.js'), /mediaErrorText\(err\)/)
    assert.match(read('pages/assessment-upload/assessment-upload.js'), /mediaErrorText\(err\)/)
    assert.match(read('pages/assessment-edit/assessment-edit.js'), /mediaErrorText\(err\)/)
  })

  const failed = results.filter(r => !r.ok)
  console.log('\n========================================')
  console.log(`总计 ${results.length} 项，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项`)
  if (failed.length) {
    console.log('\n失败项：')
    for (const f of failed) console.log(' - ' + f.label + ': ' + f.err)
    process.exitCode = 1
  }
}

main().catch(err => { console.error(err); process.exitCode = 1 })
