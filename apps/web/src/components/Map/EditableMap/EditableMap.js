import { cn } from 'util/index'
import DeckGL from '@deck.gl/react'
import {
  EditableGeoJsonLayer,
  ViewMode,
  DrawPolygonMode
} from '@deck.gl-community/editable-layers'
import { isEqual } from 'lodash/fp'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import MapGL from 'react-map-gl'
import centroid from '@turf/centroid'
import Icon from 'components/Icon'
import { mapbox } from 'config/index'

import 'mapbox-gl/dist/mapbox-gl.css'

export default function EditableMap (props) {
  const { locationObject, polygon, savePolygon, startInDrawMode, toggleModal } = props

  const fallbackCoords = {
    latitude: 35.442845,
    longitude: 7.916598,
    zoom: 12
  }
  const emptyFeatures = {
    type: 'FeatureCollection',
    features: []
  }
  const parsePolygon = (polygonToParse) => {
    try {
      return JSON.parse(polygonToParse)
    } catch (e) {
      return emptyFeatures
    }
  }
  const getFormattedPolygon = (polygonToFormat) => {
    const parsedPolygon = polygonToFormat && typeof polygonToFormat === 'string' ? parsePolygon(polygonToFormat) : polygonToFormat || null
    if (parsedPolygon?.type === 'FeatureCollection') {
      return parsedPolygon
    } else if (parsedPolygon?.type === 'Feature') {
      return {
        type: 'FeatureCollection',
        features: [parsedPolygon]
      }
    } else if (parsedPolygon?.type === 'Polygon' || parsedPolygon?.type === 'MultiPolygon') {
      const polygons = parsedPolygon.type === 'Polygon' ? [parsedPolygon.coordinates] : parsedPolygon.coordinates
      return {
        type: 'FeatureCollection',
        features: (polygons || []).map(coordinates => ({
          geometry: { type: 'Polygon', coordinates },
          properties: {},
          type: 'Feature'
        }))
      }
    } else {
      return emptyFeatures
    }
  }

  const [viewport, setViewport] = useState(fallbackCoords)
  const [mode, setMode] = useState(() => startInDrawMode ? DrawPolygonMode : ViewMode)
  const [selectedFeatureIndexes, setSelectedFeatureIndexes] = useState([])
  const [features, setFeatures] = React.useState(getFormattedPolygon(polygon))

  const centerAt = locationObject?.center
  const editorRef = useRef(null)
  // The shape drawn here last; it round-trips back through `polygon`, and recentering on it would jump the map away from where it was drawn
  const lastDrawnRef = useRef(null)

  useEffect(() => {
    setFeatures(getFormattedPolygon(polygon))
  }, [polygon])

  useEffect(() => {
    if (lastDrawnRef.current && isEqual(features, lastDrawnRef.current)) return
    const polygonCenter = !isEqual(features, emptyFeatures) ? centroid(features).geometry.coordinates : null
    const viewportLocation = polygonCenter?.length > 0
      ? {
          longitude: polygonCenter[0],
          latitude: polygonCenter[1],
          zoom: 12
        }
      : centerAt
        ? {
            longitude: parseFloat(centerAt.lng),
            latitude: parseFloat(centerAt.lat),
            zoom: 12
          }
        : fallbackCoords
    setViewport(viewportLocation)
  }, [features, centerAt?.lat, centerAt?.lng])

  const toggleMode = () => {
    setMode(mode === ViewMode ? () => DrawPolygonMode : () => ViewMode)
  }

  const onClick = useCallback((e) => {
    if (mode === ViewMode) {
      if (e.index !== undefined) {
        setSelectedFeatureIndexes([e.index])
      } else {
        setSelectedFeatureIndexes([])
      }
    }
  }, [mode])

  const onDelete = useCallback(() => {
    if (selectedFeatureIndexes.length > 0) {
      savePolygon(null)
      setFeatures(emptyFeatures)
    } else {
      setMode(() => ViewMode)
    }
  }, [selectedFeatureIndexes, savePolygon])

  const onUpdate = useCallback((payload) => {
    const { editType, updatedData } = payload
    if (editType === 'addFeature') {
      const polygonToSave = getFormattedPolygon(updatedData.features[updatedData.features.length - 1])
      setMode(() => ViewMode)
      lastDrawnRef.current = polygonToSave
      savePolygon(polygonToSave)
      setFeatures(polygonToSave)
    }
  }, [savePolygon])

  const zoomIn = () => {
    setViewport({ ...viewport, zoom: viewport.zoom + 1 })
  }
  const zoomOut = () => {
    setViewport({ ...viewport, zoom: viewport.zoom - 1 })
  }
  const expand = () => {
    toggleModal()
  }

  const drawTools = (
    <div className='absolute top-0 left-0 flex flex-col gap-2 p-2'>
      <div className='relative'>
        <button
          className={cn('w-[40px] h-[40px] rounded-lg shadow-lg bg-background text-foreground', { 'bg-focus': mode === DrawPolygonMode })}
          title='New Polygon'
          onClick={toggleMode}
        >
          <Icon name='Drawing' />
        </button>
      </div>
      <div className='relative'>
        <button
          className='w-[40px] h-[40px] rounded-lg shadow-lg bg-background text-foreground'
          title='Delete selected polygon, click polygon to select'
          onClick={onDelete}
          disabled={selectedFeatureIndexes.length === 0}
        >
          <Icon name='CircleEx' className='text-foregroun h-[20px]' />
        </button>
      </div>
      {/* We may implement this later
       <div className={cn('mapboxgl-ctrl-group mapboxgl-ctrl', classes.mapControl)}>
        <button
          className={classes.mapboxGlDrawReset}
          title='Reset Drawing'
          onClick={() => setMode(new EditingMode())}
        ><Icon name='CircleArrow' /></button>
      </div> */}
    </div>
  )

  const zoomTools = (
    <div className='absolute top-0 right-0 flex flex-col gap-2 p-2'>
      <button
        className='w-[40px] h-[40px] rounded-lg shadow-lg bg-background text-foreground'
        title='Zoom In'
        onClick={zoomIn}
      >
        <Icon name='Plus' />
      </button>
      <button
        className='w-[40px] h-[40px] rounded-lg shadow-lg bg-background text-foreground'
        title='Zoom Out'
        onClick={zoomOut}
      >
        <Icon name='Minus' />
      </button>
    </div>
  )

  const expandTools = (
    <div className='absolute left-0 bottom-0 p-2'>
      <button
        className='w-[40px] h-[40px] rounded-lg shadow-lg bg-background text-foreground'
        title='Expand'
        onClick={expand}
      >
        <Icon name='Expand' />
      </button>
    </div>
  )

  const layer = new EditableGeoJsonLayer({
    data: features,
    mode,
    selectedFeatureIndexes,
    onEdit: onUpdate
  })

  return (
    <>
      <DeckGL
        initialViewState={viewport}
        controller={{
          doubleClickZoom: false
        }}
        layers={[layer]}
        getCursor={layer.getCursor.bind(layer)} // eslint-disable-line
        style={{ position: 'relative' }}
        onClick={onClick}
        ref={editorRef}
      >
        <MapGL
          {...viewport}
          mapStyle='mapbox://styles/mapbox/satellite-streets-v12'
          mapboxAccessToken={mapbox.token}
          attributionControl={false}
        />
        {drawTools}{zoomTools}{toggleModal && expandTools}
      </DeckGL>
    </>

  )
}
