const { api, uploadFile, withTimeout } = require('../../utils/cloud')
const { requireLogin } = require('../../utils/auth')
const { markReviewsRead } = require('../../utils/notify')

Page({
  data: {
    meals: ['早餐', '午餐', '晚餐', '加餐'],
    mealIndex: 0,
    content: '',
    adherence: 'normal',
    date: '',
    today: '',
    filterDate: '',
    imagePath: '',
    fileID: '',
    submitting: false,
    records: [],
    filteredRecords: [],
    summary: { total: 0, days: 0, today: 0, week: 0 },
    recordImages: {}
  },

  onLoad() {
    const today = beijingToday()
    this.setData({ date: today, today })
    this.init()
  },

  onShow() {
    if (!this.data.submitting) this.init()
  },

  async init() {
    try {
      await requireLogin()
    } catch (err) {
      return
    }
    await Promise.all([this.loadSummary(), this.loadRecords()])
  },

  onMealChange(e) { this.setData({ mealIndex: Number(e.detail.value) }) },
  onContentInput(e) { this.setData({ content: e.detail.value }) },
  onAdherence(e) { this.setData({ adherence: e.detail.value }) },
  onDateChange(e) { this.setData({ date: e.detail.value }) },

  choosePhoto() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0]
        // wx.chooseMedia 的标准字段是 tempFilePath；path 仅作旧版兼容。
        const filePath = file && (file.tempFilePath || file.path || (typeof file === 'string' ? file : ''))
        if (!filePath) {
          console.error('chooseMedia returned no tempFilePath:', res)
          return wx.showModal({ title: '未获取到图片', content: '请选择 JPG 或 PNG 图片后重试。', showCancel: false })
        }
        if (file.size > 10 * 1024 * 1024) return wx.showToast({ title: '图片不能超过10MB', icon: 'none' })
        this.setData({ imagePath: filePath, fileID: '' })
        wx.showToast({ title: '已选择图片', icon: 'success' })
      },
      fail: (err) => {
        console.error('chooseMedia fail:', err)
        const { isMediaCancel, mediaErrorText } = require('../../utils/media')
        if (isMediaCancel(err)) return
        wx.showModal({ title: '选择图片失败', content: mediaErrorText(err), showCancel: false })
      }
    })
  },

  removePhoto() {
    this.setData({ imagePath: '', fileID: '' })
  },

  onPreviewDraft() {
    if (this.data.imagePath) wx.previewImage({ current: this.data.imagePath, urls: [this.data.imagePath] })
  },

  onDeleteRecord(e) {
    const { id } = e.currentTarget.dataset
    if (!id) return
    wx.showModal({
      title: '删除这条打卡？',
      content: '删除后教练端也将不再显示这条记录，且无法恢复。',
      confirmText: '删除',
      confirmColor: '#D32F2F',
      success: async (res) => {
        if (!res.confirm) return
        try {
          wx.showLoading({ title: '删除中', mask: true })
          await withTimeout(api.dietCheckins({ action: 'delete', id }), 20000, '删除超时，请检查网络后重试')
          wx.hideLoading()
          await Promise.all([this.loadSummary(), this.loadRecords()])
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (err) {
          wx.hideLoading()
          console.error('diet checkin delete failed:', err)
          wx.showModal({ title: '删除失败', content: (err && err.message) || '请重试', showCancel: false })
        }
      }
    })
  },

  async loadSummary() {
    const data = await api.dietCheckins({ action: 'summary' }).catch(() => null)
    if (data) this.setData({ summary: data })
  },

  async loadRecords() {
    const records = await api.dietCheckins({ action: 'listMine', limit: 365 }).catch(() => [])
    const list = records || []
    // 会员查看饮食打卡页时，把已有教练点评记为已读
    markReviewsRead('diet', list)
    const ids = list.map(item => item.fileID)
      .filter(id => id && !String(id).startsWith('data:'))
    const urlMap = ids.length ? await api.resolveFiles(ids).catch(() => ({})) : {}
    const recordImages = {}
    for (const item of list) {
      if (item.fileID && String(item.fileID).startsWith('data:')) recordImages[item._id] = item.fileID
      else if (urlMap[item.fileID]) recordImages[item._id] = urlMap[item.fileID]
    }
    const filterDate = this.data.filterDate
    this.setData({
      records: list,
      filteredRecords: filterDate ? list.filter(item => item.date === filterDate) : list,
      recordImages
    })
  },

  onFilterDateChange(e) {
    const value = String(e.detail.value || '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    const filterDate = value
    this.setData({
      filterDate,
      filteredRecords: this.data.records.filter(item => item.date === filterDate)
    })
  },

  clearFilterDate() {
    this.setData({ filterDate: '', filteredRecords: this.data.records })
  },

  async submit() {
    if (this.data.submitting) return
    const { content, imagePath } = this.data
    if (!content.trim() && !imagePath) return wx.showToast({ title: '请填写饮食内容或上传照片', icon: 'none' })
    this.setData({ submitting: true })
    wx.showLoading({ title: '正在上传并提交...', mask: true })
    try {
      let fileID = this.data.fileID
      if (imagePath && !fileID) {
        fileID = await withTimeout(
          uploadFile(`diet-checkins/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`, imagePath),
          40000,
          '图片上传超时，请换一张更小的图片重试'
        )
      }
      await withTimeout(api.dietCheckins({
        action: 'create',
        meal: this.data.meals[this.data.mealIndex],
        content,
        date: this.data.date,
        adherence: this.data.adherence,
        fileID
      }), 25000, '提交打卡超时，请检查网络后重试')
      wx.hideLoading()
      this.setData({ content: '', imagePath: '', fileID: '', adherence: 'normal' })
      await Promise.all([this.loadSummary(), this.loadRecords()])
      wx.showToast({ title: '打卡成功', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      console.error('diet checkin submit failed:', err)
      wx.showModal({ title: '打卡失败', content: (err && err.message) || '提交失败，请重试', showCancel: false })
    } finally {
      this.setData({ submitting: false })
    }
  },

  onPreview(e) {
    const url = this.data.recordImages[e.currentTarget.dataset.id]
    if (url) wx.previewImage({ current: url, urls: [url] })
  },

  onPullDownRefresh() {
    this.init().then(() => wx.stopPullDownRefresh())
  }
})

function beijingToday() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}
