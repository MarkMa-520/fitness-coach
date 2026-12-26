const { api, uploadFile, withTimeout } = require('../../utils/cloud')
const { requireLogin, getCurrentUser } = require('../../utils/auth')

Page({
  data: {
    imagePath: '',
    fileID: '',
    uploading: false,
    submitting: false,
    submitted: false,
    size: 0,
    testDate: '',
    memberName: '',
    memberRecordId: '',
    note: '',
    statusText: '',
    statusType: ''
  },

  onLoad(options) {
    const now = new Date()
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const user = getCurrentUser() || {}
    this.setData({
      testDate: date,
      memberName: options.memberName || user.nickName || '',
      memberRecordId: options.memberRecordId || ''
    })
  },

  onDateChange(e) { this.setData({ testDate: e.detail.value }) },
  onNameInput(e) { this.setData({ memberName: e.detail.value }) },
  onNoteInput(e) { this.setData({ note: e.detail.value }) },

  onPhotoTap() {
    if (this.data.imagePath) this.previewImage()
    else this.chooseImage()
  },

  chooseImage() {
    if (this.data.uploading || this.data.submitting) return
    const success = (res) => {
      const file = res.tempFiles && res.tempFiles[0]
      // wx.chooseMedia 的标准字段是 tempFilePath；path 仅作旧版兼容。
      const filePath = file && (file.tempFilePath || file.path || (typeof file === 'string' ? file : ''))
      if (!filePath) {
        console.error('chooseMedia returned no tempFilePath:', res)
        wx.showModal({ title: '未获取到图片', content: '请选择 JPG 或 PNG 图片后重试。', showCancel: false })
        return
      }
      const size = (file && file.size) || 0
      if (size > 10 * 1024 * 1024) {
        wx.showToast({ title: '图片不能超过10MB', icon: 'none' })
        return
      }
      this.setData({
        imagePath: filePath,
        fileID: '',
        size,
        submitted: false,
        statusType: 'info',
        statusText: `已选择图片${size ? `（${(size / 1024).toFixed(0)} KB）` : ''}，请点击「提交给教练」`
      })
      wx.showToast({ title: '已选择图片', icon: 'success' })
    }
    const fail = (err) => {
      console.error('chooseMedia fail:', err)
      const { isMediaCancel, mediaErrorText } = require('../../utils/media')
      if (isMediaCancel(err)) return
      wx.showModal({ title: '选择图片失败', content: mediaErrorText(err), showCancel: false })
    }
    if (wx.chooseMedia) {
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        camera: 'back',
        success,
        fail
      })
    } else {
      wx.chooseImage({
        count: 1,
        sourceType: ['album', 'camera'],
        success: res => success({ tempFiles: (res.tempFilePaths || []).map(p => ({ tempFilePath: p })) }),
        fail
      })
    }
  },

  previewImage() {
    if (!this.data.imagePath) return
    wx.previewImage({ current: this.data.imagePath, urls: [this.data.imagePath] })
  },

  async submit() {
    if (this.data.submitting) return
    const { imagePath, testDate, memberName } = this.data
    if (!imagePath) {
      this.setData({ statusType: 'error', statusText: '尚未选择图片，请先点击上方方框拍照或选择照片' })
      return wx.showModal({ title: '请先选择图片', content: '点击上方「拍照 / 选择图片」，选中照片后确认方框内已显示图片，再点提交。', showCancel: false })
    }
    if (!memberName.trim()) return wx.showToast({ title: '请填写会员姓名', icon: 'none' })
    if (!testDate) return wx.showToast({ title: '请选择体测日期', icon: 'none' })

    this.setData({ submitting: true, submitted: false, statusType: 'info', statusText: '1/3 正在检查登录状态...' })
    try {
      await withTimeout(requireLogin(), 20000, '登录检查超时，请检查网络后重试')
      let fileID = this.data.fileID
      if (!fileID) {
        this.setData({ uploading: true, statusText: '2/3 正在上传体测单图片...' })
        const ext = /\.png$/i.test(imagePath) ? 'png' : 'jpg'
        const path = `assessment-uploads/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
        fileID = await withTimeout(uploadFile(path, imagePath), 40000, '图片上传超时，请换一张更小的图片重试')
        this.setData({ fileID })
      }
      this.setData({ uploading: false, statusText: '3/3 正在提交给教练...' })
      await withTimeout(api.assessmentUploads({
        action: this.data.memberRecordId ? 'createForMember' : 'create',
        fileID,
        memberName,
        memberId: this.data.memberRecordId || undefined,
        memberRecordId: this.data.memberRecordId || undefined,
        testDate,
        note: this.data.note,
        size: this.data.size
      }), 25000, '提交体测单超时，请检查网络后重试')
      this.setData({
        submitting: false,
        submitted: true,
        statusType: 'success',
        statusText: '上传成功！教练可在「体测收件箱」查看，你可在「体测单」查看提交状态。'
      })
      wx.showModal({
        title: '上传成功',
        content: '体测单已提交给教练。你可以点下方「查看我的体测单」确认，教练审核后也能在首页看到反馈。',
        showCancel: false,
        confirmText: '知道了'
      })
    } catch (err) {
      const message = (err && err.message) || '提交失败，请重试'
      console.error('assessment upload submit failed:', err)
      this.setData({ statusType: 'error', statusText: `上传失败：${message}` })
      wx.showModal({
        title: '上传失败',
        content: message,
        showCancel: false,
        confirmText: '知道了'
      })
    } finally {
      this.setData({ submitting: false, uploading: false })
    }
  },

  goToList() {
    wx.navigateTo({ url: '/pages/assessment-inbox/assessment-inbox' })
  },

  goHome() {
    wx.reLaunch({ url: '/pages/index/index' })
  }
})
