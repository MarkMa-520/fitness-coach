// cloudfunctions/getPlan/index.js - 获取训练计划
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const action = event.action || 'list';

  try {
    // ============================================
    // action === 'list'（默认）：查询计划列表
    // ============================================
    if (action === 'list') {
      // 如果传了 memberId，查该会员的计划（教练视角）
      // 否则查自己的计划
      const targetMemberId = event.memberId || OPENID;
      const query = { memberId: targetMemberId };

      // status 筛选
      if (event.status === 'active') {
        query.status = 'active';
      } else if (event.status === 'completed') {
        query.status = _.in(['completed', 'archived']);
      } else if (event.status === 'draft') {
        query.status = 'draft';
      }

      const result = await db.collection('plans')
        .where(query)
        .orderBy('createdAt', 'desc')
        .limit(event.limit || 50)
        .get();

      return { success: true, data: result.data };
    }

    // ============================================
    // action === 'detail'：获取计划详情
    // ============================================
    if (action === 'detail' && event.planId) {
      const result = await db.collection('plans').doc(event.planId).get();
      return { success: true, data: result.data };
    }

    // ============================================
    // action === 'today'：获取今日训练
    // ============================================
    if (action === 'today') {
      const planResult = await db.collection('plans').where({
        memberId: OPENID,
        status: 'active'
      }).orderBy('createdAt', 'desc').limit(1).get();

      if (planResult.data.length === 0) {
        return { success: true, data: null };
      }

      const plan = planResult.data[0];
      const totalDays = (plan.days || []).length;
      const completedDays = (plan.days || []).filter(d => d.completed).length;
      const weekProgress = totalDays > 0 ? Math.round((completedDays / totalDays) * 100) : 0;

      return {
        success: true,
        data: {
          plan,
          weekProgress
        }
      };
    }

    // ============================================
    // action === 'current'：获取当前活跃计划
    // ============================================
    if (action === 'current') {
      const planResult = await db.collection('plans').where({
        memberId: OPENID,
        status: 'active'
      }).orderBy('createdAt', 'desc').limit(1).get();

      if (planResult.data.length === 0) {
        return { success: true, data: null };
      }

      return {
        success: true,
        data: planResult.data[0]
      };
    }

    return { success: false, message: '未知的 action' };
  } catch (err) {
    console.error('getPlan 错误:', err);
    return { success: false, message: err.message };
  }
};
