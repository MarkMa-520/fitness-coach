const { api } = require('../../utils/cloud')
const { requireLogin, isLoggedIn, isCoach } = require('../../utils/auth')
const { buildBodySummaries } = require('../../utils/body-metrics')

Page({
  data: {
    loading: true,
    isLoggedIn: false,
    loadError: '',
    records: [],
    metrics: {},
    latestDate: '',
    feedback: '',
    hasData: false
  },

  onShow() {
    this.loadData()
  },

  async loadData() {
    if (!isLoggedIn()) {
      this.setData({ loading: false, isLoggedIn: false, loadError: '', records: [], hasData: false })
      return
    }
    if (isCoach()) {
      wx.showToast({ title: '身体数据仅会员可查看', icon: 'none' })
      this.setData({ loading: false, isLoggedIn: false, loadError: '', records: [], hasData: false })
      return
    }
    this.setData({ loading: true, isLoggedIn: true, loadError: '' })
    try {
      let records = await api.bodyData()
      if (!Array.isArray(records)) throw new Error('身体数据格式异常')
      records = records.filter(item => item && item._id).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      const metrics = buildBodySummaries(records)
      const latest = records[0] || {}
      this.setData({
        records,
        metrics,
        latestDate: latest.date || '',
        feedback: latest.coachFeedback || latest.feedback || '',
        hasData: records.length > 0,
        loading: false
      })
    } catch (err) {
      console.error('load body data:', err)
      this.setData({ loading: false, loadError: err.message || '身体数据加载失败', records: [], hasData: false })
      wx.showToast({ title: err.message || '身体数据加载失败', icon: 'none' })
    }
  },

  onMetricTap(e) {
    const { key } = e.currentTarget.dataset
    wx.navigateTo({ url: `/pages/metric-detail/metric-detail?metric=${key}` })
  },

  onUpdateAssessment() {
    wx.navigateTo({ url: '/pages/assessment-upload/assessment-upload' })
  },

  onLoginTap() {
    wx.navigateTo({ url: '/pages/profile/profile' })
  },

  onPullDownRefresh() {
    this.loadData().then(() => wx.stopPullDownRefresh())
  }
})
