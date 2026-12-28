const INDEXED_HOSTS = new Set(['www.hylo.com', 'hylo.com'])

/**
 * Asks search engines not to index any host but the live site, so staging, review apps and
 * *.herokuapp.com never show up in results. robots.txt can't do this: a crawler that may not
 * fetch a page never sees that it is noindex, and can still list its address.
 */
export function keepOtherHostsOutOfSearch (req, res, next) {
  if (!INDEXED_HOSTS.has(String(req.hostname).toLowerCase())) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  }
  next()
}
