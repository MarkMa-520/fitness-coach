// pages/assessment-edit/assessment-edit.js - 录入/编辑体测记录
const { api, resolveImageUrl } = require('../../utils/cloud')

Page({
  data: {
    memberId: '',
    isEdit: false,
    assessmentId: '',
    saving: false,
    latestUpload: null,
    form: {
      date: '',
      height: '',
      weight: '',
      skeletalMuscle: '',
      bodyFat: '',
      bodyFatRate: '',
      bmi: '',
      waistHipRatio: '',
      basalMetabolism: '',
      bodyWater: '',
      fatFreeMass: '',
      muscleControl: '',
      fatControl: '',
      healthScore: '',
      dailyCalories: '',
      note: '',
      coachFeedback: '',
      images: []
    }
  },

  onLoad(options) {
    const today = new Date().toISOString().split('T')[0]
    this.setData({
      memberId: options.memberId || '',
      isEdit: !!options.assessmentId,
      assessmentId: options.assessmentId || '',
      'form.date': today
    })

    if (options.assessmentId) {
      this.loadAssessment(options.assessmentId)
    }
    if (options.memberId) {
      this.loadLatestUpload(options.memberId)
    }
  },

  async loadLatestUpload(memberId) {
    try {
      const list = await api.assessmentUploads({ action: 'listByMember', memberId })
      const latest = list && list[0]
      if (!latest) return this.setData({ latestUpload: null })
      const imageUrl = await resolveImageUrl(latest.fileID)
      this.setData({
        latestUpload: { id: latest._id, testDate: latest.testDate || '', imageUrl }
      })
      if (!this.data.isEdit && latest.testDate) this.setData({ 'form.date': latest.testDate })
    } catch (err) {
      console.warn('loadLatestUpload:', err)
    }
  },

  onPreviewLatestUpload() {
    const url = this.data.latestUpload && this.data.latestUpload.imageUrl
    if (!url) return wx.showToast({ title: '图片暂不可用', icon: 'none' })
    if (String(url).startsWith('data:')) {
      try {
        const tempPath = `${wx.env.USER_DATA_PATH}/assessment-${Date.now()}.jpg`
        wx.getFileSystemManager().writeFileSync(tempPath, url.split(',')[1], 'base64')
        return wx.previewImage({ current: tempPath, urls: [tempPath] })
      } catch (err) {
        console.error('preview latest upload:', err)
        return wx.showToast({ title: '图片预览失败', icon: 'none' })
      }
    }
    wx.previewImage({ current: url, urls: [url] })
  },

  async loadAssessment(assessmentId) {
    try {
      wx.showLoading({ title: '加载中' })
      const data = await api.assessments({ action: 'detail', assessmentId })
      if (data) {
        this.setData({ form: { ...this.data.form, ...data } })
      }
      wx.hideLoading()
    } catch (err) {
      wx.hideLoading()
      wx.showToast({ title: '加载失败', icon: 'none' })
    }
  },

  onInputChange(e) {
    const { field } = e.currentTarget.dataset
    this.setData({ [`form.${field}`]: e.detail.value })
  },

  // 自动计算 BMI
  autoCalculate() {
    const { height, weight } = this.data.form
    if (height && weight) {
      const h = parseFloat(height) / 100
      const w = parseFloat(weight)
      if (h > 0 && w > 0) {
        const bmi = (w / (h * h)).toFixed(1)
        this.setData({ 'form.bmi': bmi })
      }
    }
  },

  onHeightBlur() {
    this.autoCalculate()
  },

  onWeightBlur() {
    this.autoCalculate()
  },

  // 上传体测单图片
  async onUploadImage() {
    try {
      const { tempFiles } = await wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera']
      })
      const filePath = tempFiles[0].tempFilePath
      const cloudPath = `assessments/${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`
      const { uploadFile } = require('../../utils/cloud')
      const fileID = await uploadFile(cloudPath, filePath)
      const images = this.data.form.images || []
      images.push(fileID)
      this.setData({ 'form.images': images })
    } catch (err) {
      console.error('chooseMedia fail:', err)
      const { isMediaCancel, mediaErrorText } = require('../../utils/media')
      if (isMediaCancel(err)) return
      wx.showModal({ title: '选择图片失败', content: mediaErrorText(err), showCancel: false })
    }
  },

  onDeleteImage(e) {
    const { index } = e.currentTarget.dataset
    const images = this.data.form.images.filter((_, i) => i !== index)
    this.setData({ 'form.images': images })
  },

  validate() {
    const { form } = this.data
    if (!form.date) {
      wx.showToast({ title: '请选择体测日期', icon: 'none' })
      return false
    }
    if (!form.height || !form.weight) {
      wx.showToast({ title: '身高体重不能为空', icon: 'none' })
      return false
    }
    return true
  },

  async onSave() {
    if (!this.validate()) return

    const { isEdit, assessmentId, memberId, form } = this.data
    if (!memberId) {
      wx.showToast({ title: '缺少会员信息', icon: 'none' })
      return
    }

    try {
      this.setData({ saving: true })
      const params = {
        action: isEdit ? 'update' : 'create',
        ...form,
        memberId
      }
      if (isEdit) {
        params.assessmentId = assessmentId
      }
      await api.assessments(params)
      wx.showToast({ title: '保存成功', icon: 'success' })
      setTimeout(() => {
        wx.navigateBack()
      }, 1500)
    } catch (err) {
      console.error('saveAssessment:', err)
      wx.showToast({ title: '保存失败', icon: 'none' })
      this.setData({ saving: false })
    }
  }
})
