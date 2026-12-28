import { BookOpen, Compass, Download, Heart, HelpCircle, KeyRound, LifeBuoy, MessagesSquare, Shield } from 'lucide-react'
import React, { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDispatch } from 'react-redux'
import { Link } from 'react-router-dom'
import { useIntercom } from 'react-use-intercom'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from 'components/ui/dropdown-menu'
import ModalDialog from 'components/ModalDialog'
import SupportHyloModal from 'components/SupportHyloModal/SupportHyloModal'
import { useCookieConsent } from 'contexts/CookieConsentContext'
import { toggleNavMenu } from 'routes/AuthLayoutRouter/AuthLayoutRouter.store'
import { isSandboxMode } from 'sandbox/isSandbox'
import updateUserSettings from 'store/actions/updateUserSettings'
import { tourCatalog, isTourAvailable } from 'tours/catalog'
import { driveTour, isTourTestMode } from 'tours/useTour'
import { getCookieConsent } from 'util/cookieConsent'
import { cn } from 'util/index'
import { downloadApp, isCompactLayoutDevice, isMobileDevice } from 'util/mobile'
import { BUILDING_HYLO_ABOUT_PATH } from 'util/support'
import isWebView from 'util/webView'

const MENU_LINK = 'text-foreground hover:text-foreground'

/**
 * Link to Building Hylo's About page. The sandbox demo doesn't have that
 * group, so there it opens the real page in a new tab.
 */
const BuildingHyloLink = React.forwardRef(function BuildingHyloLink (props, ref) {
  return isSandboxMode()
    ? <a ref={ref} href={BUILDING_HYLO_ABOUT_PATH} target='_blank' rel='noreferrer' {...props} />
    : <Link ref={ref} to={BUILDING_HYLO_ABOUT_PATH} {...props} />
})

/** "Take a tour" and its list of tours. Mounted each time the help menu opens. */
function TourSubMenu ({ currentUser, closeMenu }) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  // Every tour is listed; ones whose anchors aren't on the current surface are
  // shown disabled. Availability is a DOM question, so it's measured fresh
  // each time the menu opens
  const allTours = useMemo(() => tourCatalog(t), [t])
  const [availableTourIds] = useState(() => new Set(allTours.filter(isTourAvailable).map(tour => tour.id)))
  const toursSeen = currentUser?.settings?.toursSeen

  const handleRunTour = (tour) => {
    closeMenu()
    // Let the menu finish closing before the overlay measures the anchors
    setTimeout(() => {
      driveTour(tour.steps, {
        // A finished replay counts as seen, same as an organic run
        onDestroyed: () => {
          if (isTourTestMode()) return
          const seenNow = toursSeen || []
          if (!seenNow.includes(tour.id)) {
            dispatch(updateUserSettings({ settings: { toursSeen: [...seenNow, tour.id] } }))
          }
        }
      })
    }, 150)
  }

  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid='take-a-tour'>
          <Compass className='mr-2 h-4 w-4' />
          <span>{t('Take a tour')} ({availableTourIds.size})</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className='z-[200] bg-card'>
          <DropdownMenuLabel className='text-foreground-muted font-normal'>{t('Tours for this view')}</DropdownMenuLabel>
          {allTours.map(tour => (
            <DropdownMenuItem
              key={tour.id}
              disabled={!availableTourIds.has(tour.id)}
              onClick={() => handleRunTour(tour)}
            >
              {tour.title}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
    </>
  )
}

/**
 * The "?" menu, shared by the side rail (GlobalNav) and the top bar (TopNav).
 * `showTours` adds "Take a tour" and makes the button the tours' help anchor;
 * leave it off in a layout that has no `data-tour` anchors for the tours.
 */
export default function HelpMenu ({
  currentUser,
  showTours = false,
  triggerClassName,
  iconClassName = 'w-5 h-5',
  contentSide = 'right',
  contentAlign = 'start'
}) {
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const { show: showIntercom } = useIntercom()
  const { showPreferences } = useCookieConsent()
  const [open, setOpen] = useState(false)
  const [showSupportModal, setShowSupportModal] = useState(false)
  const [showSupportHyloModal, setShowSupportHyloModal] = useState(false)
  const compactLayout = isCompactLayoutDevice()
  // The store links only go anywhere on a phone or tablet, so don't offer the
  // download at all on desktop
  const showAppStoreLink = isMobileDevice() && !isWebView()

  // A route change doesn't close the phone's slide-out nav, which would cover the page
  const closeNavMenu = useCallback(() => {
    dispatch(toggleNavMenu(false))
  }, [dispatch])

  const handleSupportClick = () => {
    const consent = getCookieConsent()
    if (consent && consent.support === false) {
      setShowSupportModal(true)
    } else {
      showIntercom()
    }
  }

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type='button'
            className={triggerClassName}
            aria-label={t('Help')}
            data-testid='help-menu-trigger'
            data-tour={showTours ? 'help' : undefined}
          >
            <HelpCircle className={iconClassName} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={contentSide}
          align={contentAlign}
          data-testid='help-menu'
          className={cn(
            'z-[200] bg-card',
            compactLayout
              ? 'min-w-[260px] [&_[role=menuitem]]:py-3 [&_[role=menuitem]]:text-base'
              : 'min-w-[260px] sm:min-w-[200px] [&_[role=menuitem]]:py-3 [&_[role=menuitem]]:text-base sm:[&_[role=menuitem]]:py-1.5 sm:[&_[role=menuitem]]:text-sm'
          )}
        >
          {showTours && <TourSubMenu currentUser={currentUser} closeMenu={() => setOpen(false)} />}
          <DropdownMenuItem onClick={handleSupportClick}>
            <MessagesSquare className='mr-2 h-4 w-4' />
            <span>{t('Feedback & Support')}</span>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <BuildingHyloLink onClick={closeNavMenu} className={MENU_LINK} data-testid='help-menu-building-hylo'>
              <LifeBuoy className='mr-2 h-4 w-4' />
              <span>{t('Join Building Hylo')}</span>
            </BuildingHyloLink>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href='https://hylozoic.gitbook.io/hylo/guides/hylo-user-guide' target='_blank' rel='noreferrer' className={MENU_LINK}>
              <BookOpen className='mr-2 h-4 w-4' />
              <span>{t('User Guide')}</span>
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to='/developer' className={MENU_LINK} data-testid='help-menu-developer'>
              <KeyRound className='mr-2 h-4 w-4' />
              <span>{t('Developer')}</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href='http://hylo.com/terms/' target='_blank' rel='noreferrer' className={MENU_LINK}>
              <Shield className='mr-2 h-4 w-4' />
              <span>{t('Terms & Privacy')}</span>
            </a>
          </DropdownMenuItem>
          {showAppStoreLink && (
            <DropdownMenuItem onClick={downloadApp}>
              <Download className='mr-2 h-4 w-4' />
              <span>{t('Download App')}</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setShowSupportHyloModal(true)} data-testid='nav-support-hylo'>
            <Heart className='mr-2 h-4 w-4' />
            <span>{t('Contribute to Hylo')}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Outside the menu: selecting an item closes it, and these dialogs have
          to outlive that close */}
      <SupportHyloModal open={showSupportHyloModal} onOpenChange={setShowSupportHyloModal} />
      {showSupportModal && (
        <ModalDialog
          closeModal={() => setShowSupportModal(false)}
          showModalTitle={false}
          submitButtonAction={() => {
            setShowSupportModal(false)
            showPreferences()
          }}
          submitButtonText={t('Edit Cookie Preferences')}
        >
          <div className='p-4'>
            <h2 className='text-xl font-semibold mb-2'>{t('Support Chat Disabled')}</h2>
            <p className='text-foreground/70 mb-4'>
              {t('To use the support chat you need to enable support cookies in your cookie preferences')}
            </p>
            <p className='text-foreground/70 mb-4'>
              {t('Click below to edit your cookie preferences')}
            </p>
            <p className='text-foreground/70 mb-2'>
              {t('You can also ask for help in Building Hylo, Hylo\'s own group.')}
            </p>
            <BuildingHyloLink
              onClick={() => {
                setShowSupportModal(false)
                closeNavMenu()
              }}
              className='inline-flex items-center gap-1.5 text-foreground underline underline-offset-2'
              data-testid='support-modal-building-hylo'
            >
              <LifeBuoy className='h-4 w-4' />
              {t('Join Building Hylo')}
            </BuildingHyloLink>
          </div>
        </ModalDialog>
      )}
    </>
  )
}
