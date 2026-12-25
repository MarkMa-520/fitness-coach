// pages/profile/profile.js
const { isLoggedIn, getCurrentUser, isCoach, isAdmin, logout, requireLogin } = require('../../utils/auth')
const { api } = require('../../utils/cloud')
const { refreshBadge, clearBadge } = require('../../utils/notify')
const { formatDuration } = require('../../utils/format')

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function todayStr() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

function formatLogDate(value) {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    const d = new Date(value + 'T00:00:00Z')
    if (isNaN(d.getTime())) return String(value)
    const weekday = WEEKDAYS[d.getUTCDay()]
    if (value === todayStr()) return `今天 · ${weekday}`
    return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${weekday}`
  }
  const d = new Date(value)
  if (isNaN(d.getTime())) return String(value)
  return formatLogDate(new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10))
}

function ratingText(rating) {
  const n = Number(rating) || 0
  if (!n) return ''
  if (n >= 8) return `自评 ${n}/10 · 状态很好`
  if (n >= 6) return `自评 ${n}/10 · 状态一般`
  return `自评 ${n}/10 · 比较吃力`
}

Page({
  data: {
    isLoggedIn: false,
    userInfo: null,
    isCoach: false,
    isAdmin: false,
    displayName: '健身伙伴',
    displayAvatar: '',
    roleText: '未登录',
    loggingOut: false,
    loading: true,
    coachStats: {
      memberCount: 0,
      pendingTotal: 0,
      pendingAssessments: 0,
      pendingDiet: 0,
      pendingLogs: 0,
      activePlans: 0,
      draftPlans: 0,
      activePhases: 0,
      draftPhases: 0,
      pendingFeedback: 0,
      pendingCoaches: 0
    },
    memberStats: {
      totalWorkouts: 0,
      totalDuration: '0分钟',
      streakDays: 0,
      weekCount: 0
    },
    // 会员端未读红点：教练回复的意见反馈 + 教练点评（训练/饮食/体测/体测单）
    memberUnread: { feedback: 0, logs: 0, diet: 0, assessment: 0, upload: 0, total: 0 },
    recentLogs: []
  },

  onShow() {
    this.initPage()
    this.syncAccount()
    this.syncBadges()
  },

  // 刷新「我的」tab 红点，并把未读数/待审核数回填到菜单
  async syncBadges() {
    const res = await refreshBadge()
    if (!res || !isLoggedIn()) return
    if (isCoach()) {
      this.setData({ 'coachStats.pendingCoaches': (res.data && res.data.pendingCoaches) || 0 })
    } else {
      this.setData({ memberUnread: res.unread })
    }
  },

  // 静默同步云端身份：管理员标记或教练被停用/待审核时刷新本页状态
  async syncAccount() {
    if (!isLoggedIn()) return
    const wasAdmin = isAdmin()
    try {
      const { refreshProfile } = require('../../utils/auth')
      const data = await refreshProfile()
      if (!data) return
      if (!isLoggedIn() || isAdmin() !== wasAdmin) this.initPage()
    } catch (err) {
      // 网络波动时沿用本地缓存，不打扰使用
    }
  },

  initPage() {
    const loggedIn = isLoggedIn()
    const user = getCurrentUser() || null
    const coach = isCoach()
    const admin = coach && isAdmin()
    const rawNick = String((user && user.nickName) || '').trim()
    const validNick = rawNick && rawNick !== '微信用户' ? rawNick : ''
    this.setData({
      isLoggedIn: loggedIn,
      userInfo: user,
      isCoach: coach,
      isAdmin: admin,
      // 不再直接显示「微信用户」：教练默认「教练」，会员默认「健身伙伴」，可在编辑资料里自定义
      displayName: validNick || (coach ? '教练' : '健身伙伴'),
      displayAvatar: (user && (user.avatarUrl || user.avatar)) || '',
      roleText: loggedIn ? (coach ? (admin ? '平台管理员' : '教练账号') : '会员账号') : '未登录',
      loading: false
    })
    if (!loggedIn) {
      this.setData({
        coachStats: { memberCount: 0, pendingTotal: 0, pendingAssessments: 0, pendingDiet: 0, pendingLogs: 0, activePlans: 0, draftPlans: 0, activePhases: 0, draftPhases: 0, pendingFeedback: 0, pendingCoaches: 0 },
        memberStats: { totalWorkouts: 0, totalDuration: '0分钟', streakDays: 0, weekCount: 0 },
        memberUnread: { feedback: 0, logs: 0, diet: 0, assessment: 0, upload: 0, total: 0 },
        recentLogs: []
      })
      return
    }
    if (coach) {
      this.setData({ recentLogs: [] })
      this.loadCoachStats()
    } else {
      this.setData({ coachStats: { memberCount: 0, pendingTotal: 0, pendingAssessments: 0, pendingDiet: 0, pendingLogs: 0, activePlans: 0, draftPlans: 0, activePhases: 0, draftPhases: 0, pendingFeedback: 0, pendingCoaches: 0 } })
      this.loadMemberStats()
      this.loadRecentLogs()
    }
  },

  async onLoginTap() {
    try {
      wx.showLoading({ title: '登录中...' })
      await requireLogin()
      wx.hideLoading()
      this.initPage()
      this.syncBadges()
      wx.showToast({ title: isCoach() ? '教练登录成功' : '会员登录成功', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      if (err && err.errMsg && err.errMsg.includes('deny')) {
        wx.showToast({ title: '已取消登录', icon: 'none' })
      } else {
        wx.showToast({ title: (err && err.message) || '登录失败，请重试', icon: 'none', duration: 5000 })
      }
    }
  },

  async loadCoachStats() {
    try {
      const data = await api.dashboard().catch(() => null)
      if (data && data.role === 'coach') {
        this.setData({
          coachStats: {
            memberCount: data.memberCount || 0,
            pendingTotal: data.pendingTotal || 0,
            pendingAssessments: data.pendingAssessments || 0,
            pendingDiet: data.pendingDiet || 0,
            pendingLogs: data.pendingLogs || 0,
            activePlans: data.activePlans || 0,
            draftPlans: data.draftPlans || 0,
            activePhases: data.activePhases || 0,
            draftPhases: data.draftPhases || 0,
            pendingFeedback: data.pendingFeedback || 0,
            pendingCoaches: this.data.coachStats.pendingCoaches || 0
          }
        })
      }
    } catch (err) {
      console.error('loadCoachStats:', err)
    }
  },

  async loadMemberStats() {
    try {
      const data = await api.saveLog({ action: 'stats' }).catch(() => null)
      if (data) {
        this.setData({
          memberStats: {
            totalWorkouts: data.totalLogs || data.totalWorkouts || 0,
            totalDuration: formatDuration(data.totalDuration || 0),
            streakDays: data.streakDays || 0,
            weekCount: data.weekCount || 0
          }
        })
      }
    } catch (err) {
      console.error('loadMemberStats:', err)
    }
    // 会员在「我的」页与首页保持一致：优先显示教练建档的会员姓名
    const dash = await api.dashboard().catch(() => null)
    if (dash && dash.role === 'member' && dash.memberName) {
      this.setData({ displayName: dash.memberName })
    }
  },

  async loadRecentLogs() {
    try {
      const data = await api.saveLog({ action: 'list', limit: 4 }).catch(() => [])
      const logs = (data || []).map(log => ({
        ...log,
        nameText: log.workoutName || log.planName || '训练打卡',
        dateText: formatLogDate(log.date || log.completedAt),
        durationText: log.duration ? formatDuration(log.duration) : '已完成',
        ratingText: ratingText(log.rating),
        reviewed: log.reviewed === true && !!log.reviewNote,
        statusText: log.reviewed === true && log.reviewNote ? '教练已点评' : '待教练点评'
      }))
      this.setData({ recentLogs: logs })
    } catch (err) {
      console.error('loadRecentLogs:', err)
    }
  },

  onLogTap() {
    wx.navigateTo({ url: '/pages/workout-data/workout-data' })
  },

  onMenuTap(e) {
    const { action } = e.currentTarget.dataset
    const coach = this.data.isCoach
    if (action === 'about') {
      wx.showModal({
        title: '关于',
        content: '健身教练小程序 v1.0.0\n教练带教 · 会员训练打卡 · 双向反馈',
        showCancel: false
      })
      return
    }
    const routes = {
      members: '/pages/coach/coach',
      assessments: '/pages/assessment-inbox/assessment-inbox',
      diet: '/pages/diet-inbox/diet-inbox',
      logs: '/pages/workout-data/workout-data',
      dietCheckin: '/pages/diet-checkin/diet-checkin',
      uploads: '/pages/assessment-inbox/assessment-inbox',
      phases: '/pages/phase/phase?tab=active',
      plans: coach ? '/pages/plan/plan?tab=active' : '/pages/plan/plan',
      drafts: '/pages/plan/plan?tab=draft',
      bodyData: '/pages/body-data/body-data',
      sleep: '/pages/sleep/sleep',
      feedback: '/pages/feedback/feedback',
      coachAdmin: '/pages/coach-admin/coach-admin'
    }
    if (routes[action]) wx.navigateTo({ url: routes[action] })
  },

  onEditProfile() {
    wx.navigateTo({ url: '/pages/profile-edit/profile-edit' })
  },

  async onLogout() {
    if (this.data.loggingOut) return
    const confirmed = await new Promise(resolve => {
      wx.showModal({
        title: '退出登录',
        content: this.data.isLoggedIn
          ? '退出后需要重新登录。当前微信已注册的身份和教练绑定关系不会改变。'
          : '当前未检测到完整登录状态，是否清除登录缓存并重新登录？',
        confirmText: '退出',
        cancelText: '取消',
        success: res => resolve(res.confirm),
        fail: () => resolve(false)
      })
    })
    if (!confirmed) return

    this.setData({ loggingOut: true })
    wx.showLoading({ title: '正在退出...', mask: true })
    try {
      await api.signOut()
    } catch (err) {
      console.warn('logout:', err)
    } finally {
      logout()
      clearBadge()
      wx.hideLoading()
      this.setData({ loggingOut: false })
      this.initPage()
      wx.showToast({ title: '已退出登录', icon: 'success' })
    }
  },

  onCoachTap() {
    wx.navigateTo({ url: '/pages/coach/coach' })
  }
})
