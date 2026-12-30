/** Logs out a request whose session belongs to a deleted account. See UserSession.blockUser. */
module.exports = async function rejectBlockedSession (req, res, next) {
  const userId = req.session?.userId
  if (!userId || !(await UserSession.isUserBlocked(userId))) return next()

  // Replaces the session with an anonymous one and removes the old one from Redis
  req.session.regenerate(next)
}
