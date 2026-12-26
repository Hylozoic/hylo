import React from 'react'
import { withTranslation } from 'react-i18next'
import classes from './ErrorBoundary.module.scss'
import errorReporter from 'client/errorReporter'
import { reloadForLoadError } from 'client/chunkReload'

/** Returns true if the error is a stale chunk load failure after a new deploy */
const isChunkLoadError = (error) =>
  error?.name === 'ChunkLoadError' ||
  error?.message?.includes('Failed to fetch dynamically imported module') ||
  error?.message?.includes('Importing a module script failed')

class ErrorBoundary extends React.Component {
  constructor (props) {
    super(props)
    this.state = { hasError: false, chunkError: false }
  }

  static getDerivedStateFromError (error) {
    if (isChunkLoadError(error)) return { hasError: true, chunkError: true }
    return { hasError: true, chunkError: false }
  }

  componentDidCatch (error, info) {
    if (isChunkLoadError(error)) {
      // Stay blank while the page reloads. If a reload already happened
      // recently, show the error message instead of a blank page.
      if (!reloadForLoadError()) this.setState({ chunkError: false })
      return
    }
    errorReporter.error(error, info)
  }

  render () {
    const { hasError, chunkError } = this.state
    if (hasError && chunkError) return null
    if (hasError) {
      const message = this.props.message || this.props.t('Oops! Something went wrong.  Try reloading the page.')
      return (
        <div className={classes.container} data-testid='error-boundary-container'>
          <div className={classes.speechBubble}>
            <div className={classes.arrow} />
            <span>{message}</span>
          </div>
          <div className={classes.axolotl} />
        </div>
      )
    }
    return this.props.children
  }
}
export default withTranslation()(ErrorBoundary)
