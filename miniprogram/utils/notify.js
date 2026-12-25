// utils/notify.js
// 红点提醒工具：
// - 教练端：直接用云端统计的待处理数量（体测/饮食/训练点评/反馈 + 管理员待审核教练）
// - 会员端：云端返回「回复/点评」时间列表，这里按本地已读记录比对出未读数
// 「我的」tab 用红点数字角标；对应菜单项用数字徽标。

const { api } = require('./cloud')
const { isLoggedIn, getCurrentUser } = require('./auth')

// tabBar 顺序：0 首页、1 动作库、2 我的
const TAB_MY_INDEX = 2

function storageKey() {
  const user = getCurrentUser() || {}
  const uid = String(user._id || user.openid || 'guest')
  return `notify_seen_v1_${uid}`
}

function loadSeen() {
  try {
    const raw = wx.getStorageSync(storageKey())
    if (!raw) return { feedback: {}, reviews: {} }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return {
      feedback: (parsed && parsed.feedback) || {},
      reviews: (parsed && parsed.reviews) || {}
    }
  } catch (err) {
    return { feedback: {}, reviews: {} }
  }
}

function saveSeen(seen) {
  try {
    wx.setStorageSync(storageKey(), seen)
  } catch (err) {
    // 本地存储失败不影响功能，下次进入会重新提示
  }
}

function feedbackTs(item) {
  return String((item && (item.repliedAt || item.updatedAt || item.createdAt)) || '')
}

function reviewTs(item) {
  return String((item && (item.reviewedAt || item.updatedAt || item.date || item.testDate || item.createdAt)) || '')
}

// 打开「意见反馈」页后，把当前所有已回复的反馈记为已读
function markFeedbackRead(items) {
  const seen = loadSeen()
  let changed = false
  for (const item of items || []) {
    const id = item && item._id
    const ts = feedbackTs(item)
    if (id && ts && seen.feedback[id] !== ts) {
      seen.feedback[id] = ts
      changed = true
    }
  }
  if (changed) saveSeen(seen)
  return changed
}

// 打开对应页面后，把该来源下已有教练点评的记录记为已读
// source: 'log' | 'diet' | 'assessment' | 'upload'
function markReviewsRead(source, items) {
  const seen = loadSeen()
  let changed = false
  for (const item of items || []) {
    if (!item || !item._id) continue
    const approved = source === 'upload'
      ? item.status === 'reviewed'
      : item.reviewed === true
    if (!approved) continue
    const text = source === 'assessment' ? item.coachFeedback : item.reviewNote
    if (!String(text || '').trim()) continue
    const key = `${source}:${item._id}`
    const ts = reviewTs(item)
    if (ts && seen.reviews[key] !== ts) {
      seen.reviews[key] = ts
      changed = true
    }
  }
  if (changed) saveSeen(seen)
  return changed
}

// 会员端：比对本地已读记录，得到各入口未读数
function computeUnread(data) {
  const unread = { feedback: 0, logs: 0, diet: 0, assessment: 0, upload: 0, total: 0 }
  if (!data || data.role !== 'member') return unread
  const seen = loadSeen()
  for (const item of data.feedbackReplies || []) {
    if (item && item.id && item.ts && seen.feedback[item.id] !== item.ts) unread.feedback++
  }
  for (const item of data.reviews || []) {
    if (!item || !item.id || !item.ts) continue
    const key = `${item.source}:${item.id}`
    if (seen.reviews[key] === item.ts) continue
    if (item.source === 'log') unread.logs++
    else if (item.source === 'diet') unread.diet++
    else if (item.source === 'upload') unread.upload++
    else unread.assessment++
  }
  unread.total = unread.feedback + unread.logs + unread.diet + unread.assessment + unread.upload
  return unread
}

// 刷新「我的」tab 上的红色数字角标
function syncTabBarBadge(count) {
  const n = Number(count) || 0
  try {
    if (n > 0) {
      wx.setTabBarBadge({
        index: TAB_MY_INDEX,
        text: n > 99 ? '99+' : String(n),
        fail() {}
      })
    } else {
      wx.removeTabBarBadge({ index: TAB_MY_INDEX, fail() {} })
    }
  } catch (err) {
    // 非 tab 页调用或低版本基础库会报错，忽略即可
  }
}

function clearBadge() {
  syncTabBarBadge(0)
}

// 拉取提醒数据并刷新 tab 角标，返回 { data, unread }
async function refreshBadge() {
  if (!isLoggedIn()) {
    clearBadge()
    return null
  }
  try {
    const data = await api.notify()
    const unread = computeUnread(data)
    const count = data && data.role === 'coach' ? (data.total || 0) : unread.total
    syncTabBarBadge(count)
    return { data, unread }
  } catch (err) {
    return null
  }
}

module.exports = {
  markFeedbackRead,
  markReviewsRead,
  computeUnread,
  syncTabBarBadge,
  clearBadge,
  refreshBadge
}
