import React from 'react'
import { render, screen } from 'util/testing/reactTestingLibraryExtended'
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
})

describe('ErrorBoundary chunk load errors', () => {
  const ChunkFailure = () => {
    throw new TypeError('Failed to fetch dynamically imported module: /assets/x.js')
  }
  let reloadMock, consoleErrorSpy

  beforeEach(() => {
    require('client/chunkReload').resetReloadStateForTests()
    window.sessionStorage.clear()
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    reloadMock = jest.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: reloadMock }
    })
  })

  afterEach(() => consoleErrorSpy.mockRestore())

  it('reloads and stays blank on the first chunk failure', () => {
    render(
      <ErrorBoundary message='An Error Message'>
        <ChunkFailure />
      </ErrorBoundary>
    )

    expect(reloadMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('error-boundary-container')).not.toBeInTheDocument()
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
  })
})
