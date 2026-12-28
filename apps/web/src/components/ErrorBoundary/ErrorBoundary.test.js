import React from 'react'
import { render, screen, fireEvent, waitFor } from 'util/testing/reactTestingLibraryExtended'
import { handleVitePreloadError } from 'client/chunkReload'
import ErrorBoundary from './ErrorBoundary'

// Mock the error reporter module
jest.mock('client/errorReporter', () => ({
  __esModule: true,
  default: {
    error: jest.fn()
  }
}))

describe('ErrorBoundary', () => {
  it('renders children correctly', () => {
    render(
      <ErrorBoundary message='An Error Message'>
        <div data-testid='child'>Child Component</div>
      </ErrorBoundary>
    )

    expect(screen.getByTestId('child')).toBeInTheDocument()
  })

  it('renders an error message when an error is thrown', () => {
    const ErrorThrowingComponent = () => {
      throw new Error('Test error')
    }

    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    render(
      <ErrorBoundary message='An Error Message'>
        <ErrorThrowingComponent />
      </ErrorBoundary>
    )

    expect(screen.getByText('An Error Message')).toBeInTheDocument()
    expect(screen.getByTestId('error-boundary-container')).toBeInTheDocument()

    consoleErrorSpy.mockRestore()
  })

  it('dismisses the boot loader so a render crash does not leave an endless loading screen', () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    window.HyloBootLoader = { ready: jest.fn(), milestone: jest.fn() }
    render(
      <ErrorBoundary>
        <ErrorThrowingComponent />
      </ErrorBoundary>
    )

    expect(window.HyloBootLoader.ready).toHaveBeenCalled()
    delete window.HyloBootLoader
    consoleErrorSpy.mockRestore()
  })

  it('offers a Reload button that reloads the page', () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const reload = jest.fn()
    const location = window.location
    Object.defineProperty(window, 'location', { configurable: true, value: { ...location, reload } })
    render(
      <ErrorBoundary>
        <ErrorThrowingComponent />
      </ErrorBoundary>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledTimes(1)
    Object.defineProperty(window, 'location', { configurable: true, value: location })
    consoleErrorSpy.mockRestore()
  })

  it('has a plain "Need help?" link to the Building Hylo About page', () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ErrorBoundary>
        <ErrorThrowingComponent />
      </ErrorBoundary>
    )

    const link = screen.getByRole('link', { name: 'Need help?' })
    expect(link).toHaveAttribute('href', '/groups/building-hylo/about')
    // A router Link would cancel the click to navigate without a page load
    expect(fireEvent.click(link)).toBe(true)
    consoleErrorSpy.mockRestore()
  })
})

const ErrorThrowingComponent = () => {
  throw new Error('Test error')
}

describe('ErrorBoundary chunk load errors', () => {
  const ChunkFailure = () => {
    throw new TypeError('Failed to fetch dynamically imported module: /assets/x.js')
  }
  let reloadMock, consoleErrorSpy

  beforeEach(() => {
    require('client/chunkReload').resetReloadStateForTests()
    window.sessionStorage.clear()
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    window.HyloBootLoader = { ready: jest.fn(), milestone: jest.fn() }
    reloadMock = jest.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: reloadMock }
    })
  })

  afterEach(() => {
    consoleErrorSpy.mockRestore()
    delete window.HyloBootLoader
  })

  it('reloads and stays blank on the first chunk failure', () => {
    render(
      <ErrorBoundary message='An Error Message'>
        <ChunkFailure />
      </ErrorBoundary>
    )

    expect(reloadMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('error-boundary-container')).not.toBeInTheDocument()
    expect(window.HyloBootLoader.ready).not.toHaveBeenCalled()
  })

  it('shows the error message instead of a blank page when it already reloaded recently', () => {
    window.sessionStorage.setItem('vite-reload-attempted', String(Date.now()))

    render(
      <ErrorBoundary message='An Error Message'>
        <ChunkFailure />
      </ErrorBoundary>
    )

    expect(reloadMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('error-boundary-container')).toBeInTheDocument()
    expect(screen.getByText('An Error Message')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(window.HyloBootLoader.ready).toHaveBeenCalled()
  })

  it('waits for a reload the vite:preloadError handler started instead of flashing the error', async () => {
    // A lazy route whose chunk is gone, failing as Vite's preload helper does in
    // a build: it dispatches vite:preloadError, then rethrows the import's error
    const StaleRoute = React.lazy(() => {
      handleVitePreloadError({ payload: new TypeError('Failed to fetch dynamically imported module: /assets/Route-abc.js'), preventDefault: jest.fn() })
      return Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/Route-abc.js'))
    })
    render(
      <ErrorBoundary>
        <React.Suspense fallback={<div data-testid='route-loading' />}>
          <StaleRoute />
        </React.Suspense>
      </ErrorBoundary>
    )
    await waitFor(() => expect(screen.queryByTestId('route-loading')).not.toBeInTheDocument())

    expect(reloadMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('error-boundary-container')).not.toBeInTheDocument()
    expect(window.HyloBootLoader.ready).not.toHaveBeenCalled()
  })
})
