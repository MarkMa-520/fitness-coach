const { api } = require('../../utils/cloud')
const { isLoggedIn, isCoach, getCurrentUser } = require('../../utils/auth')
const { refreshBadge } = require('../../utils/notify')
const { formatDuration } = require('../../utils/format')

function formatPhasePeriod(phase) {
  if (!phase) return ''
  const s = phase.startDate || ''
  const e = phase.endDate || ''
  if (s && e) return `${s} ~ ${e}`
  return s ? `${s} 开始` : (e ? `至 ${e}` : '')
}

function formatSleepMinutes(minutes) {
  const m = Number(minutes) || 0
  if (m <= 0) return '—'
  const h = Math.floor(m / 60)
  const rest = m % 60
  if (!h) return `${rest}分钟`
  return rest ? `${h}小时${rest}分钟` : `${h}小时`
}

Page({
  data: {
    isCoach: false, isLoggedIn: false, userInfo: null, choosingRole: false, loggingIn: false,
    dashboard: null, bound: false, loading: false, recommendExercises: [],
    greetingName: '健身伙伴',
    sleepDurationText: '', sleepAvgText: '', sleepQualityClass: '',
    phasePeriodText: ''
  },
  onShow() {
    this.refresh()
    // 静默刷新「我的」tab 红点（不阻塞首页渲染）
    refreshBadge()
  },
  async refresh() {
    const loggedIn = isLoggedIn()
    const coach = isCoach()
    const cachedUser = getCurrentUser() || {}
    const cachedNick = String(cachedUser.nickName || '').trim()
    const validCachedNick = cachedNick && cachedNick !== '微信用户' ? cachedNick : ''
    this.setData({
      isLoggedIn: loggedIn, isCoach: coach, userInfo: cachedUser, choosingRole: false,
      // 先用本地资料兜底，避免进入页面时闪「健身伙伴」
      greetingName: coach ? (validCachedNick || '教练') : (validCachedNick || '健身伙伴')
    })
    if (!loggedIn) return this.setData({ dashboard: null, loading: false })
    this.setData({ loading: true })
    try {
      const [dashboard, exercises] = await Promise.all([
        api.dashboard(),
        api.getExercises({ limit: 4, recommend: true }).catch(() => [])
      ])
      const sleep = (dashboard && dashboard.sleep) || { count: 0, latest: null, avgDuration: 0 }
      const latestSleep = sleep.latest
      const sleepQualityClass = !latestSleep ? ''
        : latestSleep.quality >= 8 ? 'good' : latestSleep.quality >= 6 ? 'mid' : 'low'
      const user = getCurrentUser() || {}
      const rawNick = String(user.nickName || '').trim()
      const validNick = rawNick && rawNick !== '微信用户' ? rawNick : ''
      // 教练端用本人昵称（默认「教练」）；会员端优先显示教练建档的会员姓名，其次本人昵称，不再出现「微信用户」
      const greetingName = isCoach()
        ? (validNick || '教练')
        : ((dashboard && dashboard.memberName) || validNick || '健身伙伴')
      this.setData({
        dashboard,
        greetingName,
        bound: dashboard.role === 'coach' || dashboard.bound,
        recommendExercises: exercises || [],
        sleepDurationText: latestSleep ? formatSleepMinutes(latestSleep.durationMinutes) : '',
        sleepAvgText: sleep.count ? formatSleepMinutes(sleep.avgDuration) : '',
        sleepQualityClass,
        phasePeriodText: formatPhasePeriod(dashboard.phase),
        loading: false
      })
    } catch (err) {
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '首页加载失败', icon: 'none' })
    }
  },
  onLoginTap() { this.setData({ choosingRole: true }) },
  cancelRole() { this.setData({ choosingRole: false }) },
  async chooseRole(e) {
    if (this.data.loggingIn) return
    const role = e.currentTarget.dataset.role
    this.setData({ loggingIn: true })
    wx.showLoading({ title: '登录中...', mask: true })
    try {
      const { loginAs } = require('../../utils/auth')
      const result = await loginAs(role)
      wx.hideLoading()
      if (role === 'coach' && result && (result.needApply || result.pending)) {
        this.setData({ loggingIn: false, choosingRole: false })
        wx.navigateTo({ url: '/pages/coach-apply/coach-apply' })
        return
      }
      await this.refresh()
      refreshBadge()
      wx.showToast({ title: role === 'coach' ? '教练端已就绪' : '会员端已就绪', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      this.setData({ loggingIn: false, choosingRole: false })
      wx.showToast({ title: err.message || '登录失败，请重试', icon: 'none', duration: 4000 })
    }
  },
  openTask(e) {
    const type = e.currentTarget.dataset.type
    const urls = {
      assessments: '/pages/assessment-inbox/assessment-inbox', diet: '/pages/diet-inbox/diet-inbox',
      logs: '/pages/workout-data/workout-data', members: '/pages/coach/coach'
    }
    if (urls[type]) wx.navigateTo({ url: urls[type] })
  },
  onTodayPlan() {
    if (!isLoggedIn()) return this.onLoginTap()
    if (isCoach()) return wx.navigateTo({ url: '/pages/coach/coach' })
    if (!this.data.bound) return wx.navigateTo({ url: '/pages/coach-bind/coach-bind' })
    wx.navigateTo({ url: '/pages/plan/plan' })
  },
  onPhaseTap() {
    if (!isLoggedIn()) return this.onLoginTap()
    if (!isCoach() && !this.data.bound) return wx.navigateTo({ url: '/pages/coach-bind/coach-bind' })
    wx.navigateTo({ url: '/pages/phase/phase?tab=active' })
  },
  onCreatePlan() {
    if (!isLoggedIn()) return this.onLoginTap()
    if (isCoach()) {
      wx.showToast({ title: '请先选择会员', icon: 'none' })
      return setTimeout(() => wx.navigateTo({ url: '/pages/coach/coach' }), 800)
    }
    if (!this.data.bound) return wx.navigateTo({ url: '/pages/coach-bind/coach-bind' })
    wx.showToast({ title: '训练计划由教练创建并发布', icon: 'none' })
  },
  onBodyData() {
    if (!isLoggedIn()) return this.onLoginTap()
    if (!isCoach() && !this.data.bound) return wx.navigateTo({ url: '/pages/coach-bind/coach-bind' })
    wx.navigateTo({ url: isCoach() ? '/pages/assessment-inbox/assessment-inbox' : '/pages/body-data/body-data' })
  },
  onDietTap() {
    if (!isLoggedIn()) return this.onLoginTap()
    if (!isCoach() && !this.data.bound) return wx.navigateTo({ url: '/pages/coach-bind/coach-bind' })
    wx.navigateTo({ url: isCoach() ? '/pages/diet-inbox/diet-inbox' : '/pages/diet-checkin/diet-checkin' })
  },
  onWorkoutDataTap() {
    if (!isLoggedIn()) return this.onLoginTap()
    wx.navigateTo({ url: '/pages/workout-data/workout-data' })
  },
  onSleepTap() {
    if (!isLoggedIn()) return this.onLoginTap()
    if (!isCoach() && !this.data.bound) return wx.navigateTo({ url: '/pages/coach-bind/coach-bind' })
    wx.navigateTo({ url: '/pages/sleep/sleep' })
  },
  onFeedbackTap() {
    if (!isLoggedIn()) return this.onLoginTap()
    const item = this.data.dashboard && this.data.dashboard.feedback
    if (!item) return wx.navigateTo({ url: '/pages/diet-checkin/diet-checkin' })
    if (item.source === 'assessment_upload') return wx.navigateTo({ url: '/pages/assessment-inbox/assessment-inbox' })
    if (item.reviewNote && item.meal) return wx.navigateTo({ url: '/pages/diet-checkin/diet-checkin' })
    if (item.coachFeedback && !item.reviewNote) return wx.navigateTo({ url: '/pages/body-data/body-data' })
    wx.navigateTo({ url: '/pages/workout-data/workout-data' })
  },
  onUploadsTap() {
    if (!isLoggedIn()) return this.onLoginTap()
    if (!isCoach() && !this.data.bound) return wx.navigateTo({ url: '/pages/coach-bind/coach-bind' })
    wx.navigateTo({ url: '/pages/assessment-inbox/assessment-inbox' })
  },
  onPullDownRefresh() { this.refresh().then(() => wx.stopPullDownRefresh()) }
})
