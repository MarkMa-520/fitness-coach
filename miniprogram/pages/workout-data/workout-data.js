const { api } = require('../../utils/cloud')
const { requireLogin, isCoach } = require('../../utils/auth')
const { markReviewsRead } = require('../../utils/notify')

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function todayStr() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

// 把 2026-12-24 显示为「12月24日 周三」，今天的标注为「今天 · 周三」
function formatDateWithWeekday(dateStr) {
  if (!dateStr) return '日期未知'
  const d = new Date(dateStr + 'T00:00:00Z')
  if (isNaN(d.getTime())) return dateStr
  const weekday = WEEKDAYS[d.getUTCDay()]
  if (dateStr === todayStr()) return `今天 · ${weekday}`
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${weekday}`
}

function ratingText(rating) {
  const n = Number(rating) || 0
  if (!n) return ''
  if (n >= 8) return '状态很好'
  if (n >= 6) return '状态一般'
  return '比较吃力'
}

Page({
  data: {
    stats: { totalWorkouts: 0, totalLogs: 0, totalDuration: 0, totalCalories: 0, streakDays: 0, todayCount: 0, weekCount: 0 },
    week: [],
    records: [],
    filteredRecords: [],
    today: '',
    planId: '',
    planName: '',
    workoutName: '',
    duration: '',
    feedback: '',
    rating: 0,
    ratingScores: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    saving: false,
    coachMode: false,
    reviewId: '',
    reviewNote: '',
    // 「记一次训练」底部弹层
    sheetVisible: false,
    logDate: '',
    logDateText: '',
    filterDate: ''
  },

  onLoad(options = {}) {
    const planName = options.name ? decodeURIComponent(options.name) : ''
    const planDuration = options.duration ? String(decodeURIComponent(options.duration)) : ''
    const init = { today: todayStr(), sheetVisible: !!options.planId }
    if (options.planId) init.planId = decodeURIComponent(options.planId)
    if (planName) {
      init.planName = planName
      init.workoutName = planName
    }
    if (planDuration) init.duration = planDuration
    init.logDate = init.today
    init.logDateText = formatDateWithWeekday(init.today)
    this.setData(init)
    this.init()
  },

  onShow() { if (!this.data.saving) this.init() },

  async init() {
    try { await requireLogin() } catch (err) { return }
    const coachMode = isCoach()
    this.setData({ coachMode })
    if (!coachMode) await this.loadStats()
    await this.loadRecords()
  },

  async loadStats() {
    const stats = await api.saveLog({ action: 'dashboard' }).catch(() => null)
    if (stats) this.setData({
      stats,
      week: (stats.week || []).map((day) => ({
        ...day,
        weekday: ['日', '一', '二', '三', '四', '五', '六'][new Date(day.date + 'T00:00:00Z').getUTCDay()],
        isToday: day.date === todayStr(),
        height: Math.max(12, Math.min(120, day.duration / 2))
      }))
    })
  },

  async loadRecords() {
    const records = await api.saveLog({ action: this.data.coachMode ? 'listCoach' : 'list', limit: 365 }).catch(() => [])
    // 会员查看训练记录时，把已有教练点评记为已读
    if (!this.data.coachMode) markReviewsRead('log', records || [])
    const list = (records || []).map(item => ({
      ...item,
      dateText: formatDateWithWeekday(item.date),
      durationText: item.duration ? `${item.duration}分钟` : '已完成动作',
      nameText: item.workoutName || '训练打卡',
      ratingText: ratingText(item.rating),
      rating: Number(item.rating) || 0
    }))
    const filterDate = this.data.filterDate
    this.setData({
      records: list,
      filteredRecords: filterDate ? list.filter(item => item.date === filterDate) : list
    })
  },

  onFilterDateChange(e) {
    const value = String(e.detail.value || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    this.setData({
      filterDate: value,
      filteredRecords: this.data.records.filter(item => item.date === value)
    })
  },

  clearFilterDate() {
    this.setData({ filterDate: '', filteredRecords: this.data.records })
  },

  onNameInput(e) { this.setData({ workoutName: e.detail.value }) },
  onDurationInput(e) { this.setData({ duration: e.detail.value }) },
  onFeedbackInput(e) { this.setData({ feedback: e.detail.value }) },
  onRatingTap(e) {
    this.setData({ rating: Number(e.currentTarget.dataset.score) })
  },

  // 「记一次训练」弹层：默认记今天，可选之前的日期补记
  openLogSheet() {
    if (this.data.coachMode) return
    this.setData({
      sheetVisible: true,
      logDate: this.data.logDate || todayStr(),
      logDateText: formatDateWithWeekday(this.data.logDate || todayStr())
    })
  },
  closeLogSheet() {
    this.setData({ sheetVisible: false })
  },
  noop() {},
  onDateChange(e) {
    const value = String(e.detail.value || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    if (value > todayStr()) return wx.showToast({ title: '不能记未来的训练', icon: 'none' })
    this.setData({ logDate: value, logDateText: formatDateWithWeekday(value) })
  },

  async saveWorkout() {
    if (this.data.saving) return
    const duration = Number(this.data.duration)
    if (!duration || duration > 600) return wx.showToast({ title: '请填写1到600分钟的时长', icon: 'none' })
    if (!this.data.rating) return wx.showToast({ title: '请给本次训练打 1~10 分', icon: 'none' })
    const logDate = this.data.planId ? todayStr() : (this.data.logDate || todayStr())
    if (logDate > todayStr()) return wx.showToast({ title: '训练日期不能晚于今天', icon: 'none' })
    this.setData({ saving: true })
    wx.showLoading({ title: '保存中', mask: true })
    try {
      await api.saveLog({
        action: 'saveWorkout',
        date: logDate,
        planId: this.data.planId || undefined,
        workoutName: this.data.workoutName || this.data.planName || '自主训练',
        duration,
        feedback: this.data.feedback,
        rating: this.data.rating
      })
      wx.hideLoading()
      this.setData({
        workoutName: this.data.planId ? (this.data.planName || '') : '',
        duration: '',
        feedback: '',
        rating: 0,
        sheetVisible: false,
        logDate: todayStr(),
        logDateText: formatDateWithWeekday(todayStr())
      })
      await Promise.all([this.loadStats(), this.loadRecords()])
      wx.showToast({ title: '训练已记录，教练可点评', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },

  onReview(e) {
    const id = e.currentTarget.dataset.id
    const item = (this.data.records || []).find(record => record._id === id) || {}
    this.setData({ reviewId: id, reviewNote: item.reviewNote || '' })
  },
  onReviewInput(e) { this.setData({ reviewNote: e.detail.value }) },
  async saveReview() {
    if (!this.data.reviewId) return
    this.setData({ saving: true })
    try {
      await api.saveLog({ action: 'review', id: this.data.reviewId, reviewNote: this.data.reviewNote })
      this.setData({ reviewId: '', reviewNote: '' })
      await this.loadRecords()
      wx.showToast({ title: '点评已发送', icon: 'success' })
    } catch (err) { wx.showToast({ title: err.message || '点评失败', icon: 'none' }) }
    finally { this.setData({ saving: false }) }
  },

  onPullDownRefresh() {
    this.init().then(() => wx.stopPullDownRefresh())
  }
})
