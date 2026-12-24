// pages/assessment-list/assessment-list.js - 体测记录列表
const { api } = require('../../utils/cloud')

Page({
  data: {
    memberId: '',
    assessments: [],
    loading: true
  },

  onLoad(options) {
    this.setData({ memberId: options.memberId || '' })
  },

  onShow() {
    this.loadAssessments()
  },

  async loadAssessments() {
    try {
      this.setData({ loading: true })
      const data = await api.assessments({
        action: 'list',
        memberId: this.data.memberId,
        limit: 50
      })
      this.setData({
        assessments: data || [],
        loading: false
      })
    } catch (err) {
      console.error('loadAssessments:', err)
      this.setData({ loading: false })
    }
  },

  onAddTap() {
    wx.navigateTo({
      url: `/pages/assessment-edit/assessment-edit?memberId=${this.data.memberId}`
    })
  },

  onItemTap(e) {
    const { id } = e.currentTarget.dataset
    wx.navigateTo({
      url: `/pages/assessment-edit/assessment-edit?assessmentId=${id}&memberId=${this.data.memberId}`
    })
  },

  onDeleteTap(e) {
    const { id } = e.currentTarget.dataset
    wx.showModal({
      title: '确认删除',
      content: '删除后不可恢复，确定吗？',
      success: async (res) => {
        if (res.confirm) {
          try {
            await api.assessments({ action: 'delete', assessmentId: id })
            wx.showToast({ title: '已删除', icon: 'success' })
            this.loadAssessments()
          } catch (err) {
            wx.showToast({ title: '删除失败', icon: 'none' })
          }
        }
      }
    })
  },

  onPullDownRefresh() {
    this.loadAssessments().then(() => {
      wx.stopPullDownRefresh()
    })
  }
})
