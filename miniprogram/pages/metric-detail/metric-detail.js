const { api } = require('../../utils/cloud')
const { requireLogin, isLoggedIn, isCoach } = require('../../utils/auth')
const { markReviewsRead } = require('../../utils/notify')
const { getMetricDefinition, buildMetricSummary } = require('../../utils/body-metrics')

Page({
  data: {
    metricKey: 'weight',
    loading: true,
    summary: null,
    feedback: '',
    firstDate: '',
    lastDate: ''
  },

  onLoad(options) {
    const metric = getMetricDefinition(options.metric)
    wx.setNavigationBarTitle({ title: `${metric.label}趋势` })
    this.setData({ metricKey: metric.key })
  },

  onShow() {
    this.loadData()
  },

  async loadData() {
    if (!isLoggedIn()) {
      this.setData({ loading: false })
      return
    }
    if (isCoach()) {
      this.setData({ loading: false })
      wx.showToast({ title: '这是会员指标页', icon: 'none' })
      return
    }
    this.setData({ loading: true })
    try {
      const records = (await api.bodyData()) || []
      markReviewsRead('assessment', records)
      const summary = buildMetricSummary(records, this.data.metricKey)
      const latestFeedback = (records || []).find(item => item.reviewed === true && (item.coachFeedback || item.feedback)) || {}
      const dates = summary.history.map(item => item.date).filter(Boolean)
      this.setData({
        summary,
        feedback: latestFeedback.coachFeedback || latestFeedback.feedback || '',
        firstDate: dates[dates.length - 1] || '',
        lastDate: dates[0] || '',
        loading: false
      })
    } catch (err) {
      console.error('load metric detail:', err)
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '趋势加载失败', icon: 'none' })
    }
  },

  onUpdateAssessment() {
    wx.navigateTo({ url: '/pages/assessment-upload/assessment-upload' })
  },

  onPullDownRefresh() {
    this.loadData().then(() => wx.stopPullDownRefresh())
  }
})
