// WP-FIX UI-14 (§13.1): who can act on a document's current step in this system. The flow node names the business
// post (财务负责人、车间负责人 …); the status fields also show the system post and the named users who can act now,
// read from the same workbench rules that offer them the task. The node text itself still comes from modules.json.
import {unifiedWorkbenchTasks} from './workbench.mjs';
import {users} from './domain/context.mjs';
import {accountPosts, activePost, nodeRolePosts, postLabel, postsConfigured} from './domain/post-authorization.mjs';
import {documentActors} from './ui/document-actors.mjs'; // WP-FIX CLOSE-ui-p2-1 (AUD-1-ui-e2e-6)

const systemPost = (progress, d) =>
  progress.view === 'C'
    ? '经办员'
    : progress.view === 'A'
      ? '审核员'
      : d.code === 'VOUCH'
        ? '记账员'
        : progress.node?.kind === 'approval'
          ? '审核员'
          : '执行员';
const named = user => `${user.name}（${user.role}）`;

export function progressHandlers(state, d, progress, list = users) {
  if (!progress || !d) return '';
  if (progress.assignee) return progress.assignee;
  const actors = stepActors(state, d, progress, list);
  return actors.length ? actors.map(named).join('、') : `系统岗位：${systemPost(progress, d)}`;
}
// WP-FIX CLOSE-ui-p2-1 (AUD-1-ui-e2e-6): the users who can act on the current step. The 提交 / 批准 / execute steps use the
// checks of those buttons; other steps (质量复核、领料签收 …) use the workbench rule that offers the task.
export function stepActors(state, d, progress, list = users) {
  return (
    documentActors(state, d, progress, list) ||
    list.filter(user => {
      try {
        return unifiedWorkbenchTasks(state, user, 'all').some(task => task.id === d.id && task.actionable);
      } catch {
        return false;
      }
    })
  );
}

// WP-FIX UI-14 / ORG-01 (§13.1, Q13): the named post (具名岗位) that stands for the node post of the current step: the post
// of the current approval step, or the configured posts mapped to the flow node post. Unmapped node posts say so.
// WP-FIX CLOSE-ui-p2-1 (AUD-1-ui-e2e-6): only posts held by the users who can act on the step (stepActors, the same list
// as 可办理人员) are shown. When none of them holds the post mapped to the flow node post, their own posts are shown with
// the node post they act for, instead of naming a post whose holders cannot act on this step.
export function progressPost(state, d, progress, list = users) {
  if (!progress || !d) return '';
  const on = state.accessDate || '2026-09-30';
  const actors = progress.assignee ? [] : stepActors(state, d, progress, list);
  const held = posts =>
    actors.length ? posts.filter(post => actors.some(user => (post.content?.accounts || []).includes(user.id))) : posts;
  if (progress.view === 'A') {
    const key = d.approvalPlan?.stepPosts?.[d.approvalPlan.index ?? 0];
    if (key) {
      const post = activePost(state, key, on, d.org);
      if (!post) return `${key}（岗位在 ${on} 无有效配置）`;
      if (held([post]).length) return postLabel(post);
    }
  }
  const role = progress.node?.role || '';
  if (role === '规则引擎') return '系统规则判定（不设人工岗位）';
  if (!postsConfigured(state, d.org)) return '尚未配置具名岗位（待企业确认 Q13）';
  const posts = nodeRolePosts(state, role, on, d.org),
    shown = held(posts);
  if (shown.length) return shown.map(postLabel).join('、');
  if (actors.length) {
    const own = [
      ...new Map(actors.flatMap(user => accountPosts(state, user.id, on, d.org)).map(post => [post.key, post])).values()
    ];
    return own.length
      ? `${own.map(postLabel).join('、')}（代流程岗位「${role}」办理）`
      : '可办理人员未担任具名岗位（待企业确认 Q13）';
  }
  return posts.length ? posts.map(postLabel).join('、') : `「${role}」尚未对应具名岗位（待企业确认 Q13）`;
}
