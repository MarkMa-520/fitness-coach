// cloudfunctions/assessments/index.js - 体测记录管理
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const action = event.action || 'list';

  try {
    // ============================================
    // action === 'create'：保存体测记录
    // ============================================
    if (action === 'create') {
      const {
        memberId,
        date,
        height,
        weight,
        skeletalMuscle,
        bodyFat,
        bodyFatRate,
        bmi,
        waistHipRatio,
        basalMetabolism,
        bodyWater,
        fatFreeMass,
        muscleControl,
        fatControl,
        healthScore,
        dailyCalories,
        note,
        images
      } = event;

      if (!memberId) {
        return { success: false, message: '会员ID不能为空' };
      }

      const data = {
        memberId,
        coachId: OPENID,
        date: date || new Date().toISOString().split('T')[0],
        height: parseFloat(height) || 0,
        weight: parseFloat(weight) || 0,
        skeletalMuscle: parseFloat(skeletalMuscle) || 0,
        bodyFat: parseFloat(bodyFat) || 0,
        bodyFatRate: parseFloat(bodyFatRate) || 0,
        bmi: parseFloat(bmi) || 0,
        waistHipRatio: parseFloat(waistHipRatio) || 0,
        basalMetabolism: parseInt(basalMetabolism) || 0,
        bodyWater: parseFloat(bodyWater) || 0,
        fatFreeMass: parseFloat(fatFreeMass) || 0,
        muscleControl: parseFloat(muscleControl) || 0,
        fatControl: parseFloat(fatControl) || 0,
        healthScore: parseInt(healthScore) || 0,
        dailyCalories: parseInt(dailyCalories) || 0,
        note: note || '',
        images: images || [],
        createdAt: db.serverDate(),
        updatedAt: db.serverDate()
      };

      const result = await db.collection('assessments').add({ data });
      return { success: true, assessmentId: result._id, message: '体测记录保存成功' };
    }

    // ============================================
    // action === 'update'：更新体测记录
    // ============================================
    if (action === 'update' && event.assessmentId) {
      const { assessmentId } = event;
      const record = await db.collection('assessments').doc(assessmentId).get();
      if (!record.data) {
        return { success: false, message: '记录不存在' };
      }
      if (record.data.coachId !== OPENID) {
        return { success: false, message: '无权限' };
      }

      const updateData = { updatedAt: db.serverDate() };
      const numberFields = ['height', 'weight', 'skeletalMuscle', 'bodyFat', 'bodyFatRate', 'bmi', 'waistHipRatio', 'basalMetabolism', 'bodyWater', 'fatFreeMass', 'muscleControl', 'fatControl', 'healthScore', 'dailyCalories'];
      const stringFields = ['date', 'note'];

      numberFields.forEach(f => {
        if (event[f] !== undefined) updateData[f] = parseFloat(event[f]) || 0;
      });
      stringFields.forEach(f => {
        if (event[f] !== undefined) updateData[f] = event[f];
      });
      if (event.images !== undefined) updateData.images = event.images;

      await db.collection('assessments').doc(assessmentId).update({ data: updateData });
      return { success: true, message: '体测记录更新成功' };
    }

    // ============================================
    // action === 'list'：查询体测记录列表
    // ============================================
    if (action === 'list') {
      const { memberId, limit = 20 } = event;
      let query = {};
      if (memberId) {
        query.memberId = memberId;
      } else {
        query.memberId = OPENID;
      }

      const result = await db.collection('assessments')
        .where(query)
        .orderBy('date', 'desc')
        .limit(limit)
        .get();

      return { success: true, data: result.data };
    }

    // ============================================
    // action === 'latest'：获取最新一次体测
    // ============================================
    if (action === 'latest') {
      const { memberId } = event;
      const targetId = memberId || OPENID;
      const result = await db.collection('assessments')
        .where({ memberId: targetId })
        .orderBy('date', 'desc')
        .limit(1)
        .get();

      return { success: true, data: result.data[0] || null };
    }

    // ============================================
    // action === 'detail'：获取单条体测详情
    // ============================================
    if (action === 'detail' && event.assessmentId) {
      const result = await db.collection('assessments').doc(event.assessmentId).get();
      return { success: true, data: result.data || null };
    }

    // ============================================
    // action === 'delete'：删除体测记录
    // ============================================
    if (action === 'delete' && event.assessmentId) {
      const record = await db.collection('assessments').doc(event.assessmentId).get();
      if (!record.data) {
        return { success: false, message: '记录不存在' };
      }
      if (record.data.coachId !== OPENID) {
        return { success: false, message: '无权限' };
      }
      await db.collection('assessments').doc(event.assessmentId).remove();
      return { success: true, message: '体测记录已删除' };
    }

    return { success: false, message: '未知的 action' };
  } catch (err) {
    console.error('assessments 错误:', err);
    return { success: false, message: err.message };
  }
};
