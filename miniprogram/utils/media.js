// utils/media.js - 选图相关错误处理
// 微信隐私协议未声明对应接口时会返回 errno 112:
// "chooseMedia:fail api scope is not declared in the privacy agreement"
// 这类问题只能在微信公众平台补充《用户隐私保护指引》并审核通过后生效，
// 前端无法绕过，这里把英文报错转成用户可理解的中文提示。

function isMediaCancel(err) {
  const msg = String((err && err.errMsg) || '')
  return msg.includes('cancel') || msg.includes('取消')
}

function mediaErrorText(err) {
  const msg = String((err && err.errMsg) || '')
  if ((err && err.errno === 112) || msg.includes('api scope is not declared in the privacy agreement')) {
    return '小程序尚未生效「收集你选中的照片或视频信息」隐私声明。需在微信公众平台补充该声明，审核通过后约 5 分钟重新进入小程序再试。'
  }
  if (msg.includes('appid privacy api banned')) {
    return '小程序隐私接口权限已被回收，请在微信公众平台完善《用户隐私保护指引》并重新提审发布。'
  }
  if (msg.includes('用户拒绝') || msg.includes('用户未同意') || msg.includes('auth deny') || msg.includes('privacy')) {
    return '需要先同意《隐私保护指引》才能选择照片，可在右上角「…」→「设置」中检查授权后重试。'
  }
  if (msg.includes('size') || msg.includes('超出')) {
    return '图片过大，请选择 10MB 以内的 JPG/PNG 图片。'
  }
  return msg || '请重新选择 JPG/PNG 图片'
}

module.exports = { isMediaCancel, mediaErrorText }
