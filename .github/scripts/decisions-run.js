'use strict'
// Runs from .github/workflows/decisions.yml through actions/github-script.
// Every run replays all /ask and /decide comments on the issue or PR in order, so a run that
// GitHub dropped from the concurrency queue is caught up by the next one. applyCommand() skips
// commands that are already in the body, so replaying changes nothing that was already applied.

const { applyCommand, normalize, parseCommand } = require('./decisions')

const WRITE_PERMISSIONS = ['admin', 'maintain', 'write']

module.exports = async function run ({ context, core, github }) {
  const { owner, repo } = context.repo
  const issueNumber = context.payload.issue.number
  const trigger = context.payload.comment

  const permissions = new Map()
  async function canWrite (login) {
    if (!permissions.has(login)) {
      try {
        const { data } = await github.rest.repos.getCollaboratorPermissionLevel({ owner, repo, username: login })
        permissions.set(login, WRITE_PERMISSIONS.includes(data.permission))
      } catch (e) {
        permissions.set(login, false)
      }
    }
    return permissions.get(login)
  }

  const comments = await github.paginate(github.rest.issues.listComments, {
    issue_number: issueNumber, owner, per_page: 100, repo
  })
  const { data: issue } = await github.rest.issues.get({ issue_number: issueNumber, owner, repo })
  const original = normalize(issue.body)
  let body = original
  let triggerResult = null

  for (const comment of comments) {
    const cmd = parseCommand(comment.body)
    if (!cmd || comment.user.type === 'Bot') continue
    const isTrigger = comment.id === trigger.id
    if (!(await canWrite(comment.user.login))) {
      if (isTrigger) triggerResult = { error: 'Only people with write access to this repository can use `/ask` and `/decide`.' }
      continue
    }
    const result = applyCommand(body, cmd, {
      author: comment.user.login,
      commentId: comment.id,
      date: comment.created_at.slice(0, 10),
      url: comment.html_url
    })
    if (!result.error) body = result.body
    if (isTrigger) triggerResult = result
    core.info(`#${comment.id} ${cmd.verb} ${cmd.id || ''}: ${result.summary}`)
  }

  if (body !== original) {
    await github.rest.issues.update({ body, issue_number: issueNumber, owner, repo })
    core.info('Updated the Questions & decisions section.')
  }

  if (triggerResult && triggerResult.error) {
    await github.rest.reactions.createForIssueComment({ comment_id: trigger.id, content: 'confused', owner, repo })
    await github.rest.issues.createComment({
      body: `@${trigger.user.login} ${triggerResult.error}`,
      issue_number: issueNumber,
      owner,
      repo
    })
    core.warning(triggerResult.error)
  } else if (triggerResult) {
    await github.rest.reactions.createForIssueComment({ comment_id: trigger.id, content: '+1', owner, repo })
  }
}
