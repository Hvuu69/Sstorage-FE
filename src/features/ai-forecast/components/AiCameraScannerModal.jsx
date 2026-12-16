import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Input, Select } from '../../../shared/ui/index.js'
import {
  cameraErrorMessage,
  createCameraFrameDecoder,
  createScanDeduper,
  createVideoConstraints,
  listCameraDevices,
  startVideoFrameScanner,
  stopScanner,
  waitForVideoDimensions,
} from '../../identification/scanner/scannerRuntime.js'
import { aiForecastApi } from '../api/aiForecastApi.js'

export default function AiCameraScannerModal({ open, onClose, onCodeScanned }) {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const controlRef = useRef(null)
  const decoderRef = useRef(null)
  const dedupeRef = useRef(createScanDeduper())
  const sessionRef = useRef(0)

  const [cameras, setCameras] = useState([])
  const [selectedDeviceId, setSelectedDeviceId] = useState('')
  const [cameraState, setCameraState] = useState('idle') // idle | starting | active | error
  const [cameraError, setCameraError] = useState('')
  const [manualCode, setManualCode] = useState('')
  const [skuSuggestions, setSkuSuggestions] = useState([])

  const stopCamera = useCallback(() => {
    sessionRef.current += 1
    stopScanner(controlRef.current, videoRef.current)
    controlRef.current = null
    setCameraState('idle')
  }, [])

  const startCamera = useCallback(
    async (deviceIdOverride) => {
      const currentSession = ++sessionRef.current
      stopScanner(controlRef.current, videoRef.current)
      controlRef.current = null
      dedupeRef.current.reset()
      setCameraError('')
      setCameraState('starting')

      const mediaDevices = globalThis.navigator?.mediaDevices
      if (!mediaDevices?.getUserMedia) {
        setCameraState('error')
        setCameraError(
          'Trình duyệt hoặc môi trường hiện tại không hỗ trợ truy cập camera (cần HTTPS hoặc localhost). Vui lòng nhập hoặc chọn mã SKU thủ công bên dưới.',
        )
        return
      }

      try {
        const stream = await mediaDevices.getUserMedia(
          createVideoConstraints(deviceIdOverride || selectedDeviceId || undefined),
        )
        if (sessionRef.current !== currentSession) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }

        const videoEl = videoRef.current
        if (!videoEl) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        videoEl.srcObject = stream
        await videoEl.play()
        await waitForVideoDimensions(videoEl, 5000)

        if (sessionRef.current !== currentSession) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }

        if (!decoderRef.current) {
          decoderRef.current = await createCameraFrameDecoder()
        }

        const refreshed = await listCameraDevices(mediaDevices).catch(() => [])
        if (sessionRef.current === currentSession && refreshed.length > 0) {
          setCameras(refreshed)
        }

        setCameraState('active')
        controlRef.current = startVideoFrameScanner({
          videoElement: videoEl,
          canvasElement: canvasRef.current,
          frameDecoder: decoderRef.current,
          intervalMs: 320,
          onResult: (result) => {
            const rawText = result?.getText?.()?.trim()
            if (!rawText || !dedupeRef.current(rawText)) return
            stopCamera()
            onCodeScanned?.(rawText)
          },
          onMiss: () => dedupeRef.current.markAbsent(),
          onError: (err) => {
            setCameraState('error')
            setCameraError(cameraErrorMessage(err))
          },
        })
      } catch (err) {
        if (sessionRef.current !== currentSession) return
        setCameraState('error')
        setCameraError(cameraErrorMessage(err))
      }
    },
    [selectedDeviceId, stopCamera, onCodeScanned],
  )

  useEffect(() => {
    if (!open) {
      sessionRef.current += 1
      stopScanner(controlRef.current, videoRef.current)
      controlRef.current = null
      return undefined
    }

    let active = true
    // Load live warehouse SKUs for quick manual fallback selection
    aiForecastApi
      .catalog({ source_dataset: 'wms_live' })
      .then((cat) => {
        if (active && Array.isArray(cat?.skus)) {
          setSkuSuggestions(cat.skus.slice(0, 60))
        }
      })
      .catch(() => {})

    const startTimer = setTimeout(() => {
      if (active) startCamera()
    }, 60)

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        stopCamera()
        onClose?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)

    return () => {
      active = false
      clearTimeout(startTimer)
      window.removeEventListener('keydown', onKeyDown)
      stopCamera()
    }
  }, [open, startCamera, stopCamera, onClose])

  if (!open) return null

  const handleManualSubmit = (e) => {
    e.preventDefault()
    const clean = manualCode.trim()
    if (!clean) return
    stopCamera()
    setManualCode('')
    onCodeScanned?.(clean)
  }

  return (
    <div
      className="swh-scan-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Quét mã sản phẩm QR & Barcode"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopCamera()
          onClose?.()
        }
      }}
    >
      <div className="swh-scan-modal card">
        <header className="swh-scan-head">
          <div>
            <h3>⊞ Quét sản phẩm (Camera QR &amp; Barcode)</h3>
            <small>Hỗ trợ QR Code, EAN-13, UPC-A, CODE-128 · Tự tra cứu kho SMARTWH ngay sau khi quét</small>
          </div>
          <button
            type="button"
            className="swh-scan-close"
            aria-label="Đóng camera quét mã"
            onClick={() => {
              stopCamera()
              onClose?.()
            }}
          >
            ×
          </button>
        </header>

        <div className="swh-scan-body">
          {/* Camera viewport */}
          <div className="swh-scan-viewport">
            <video ref={videoRef} playsInline muted className="swh-scan-video" />
            <canvas ref={canvasRef} hidden />
            {cameraState === 'active' && (
              <div className="swh-scan-reticle" aria-hidden="true">
                <span />
              </div>
            )}
            {cameraState === 'starting' && (
              <div className="swh-scan-overlay">Đang khởi động camera…</div>
            )}
            {cameraState === 'error' && (
              <div className="swh-scan-overlay error">
                <p>{cameraError}</p>
                <Button size="small" variant="secondary" onClick={() => startCamera()}>
                  ↻ Thử mở lại camera
                </Button>
              </div>
            )}
          </div>

          {cameras.length > 1 && (
            <div className="swh-scan-camera-select">
              <label htmlFor="swh-camera-pick">Chọn camera:</label>
              <Select
                id="swh-camera-pick"
                value={selectedDeviceId}
                onChange={(e) => {
                  setSelectedDeviceId(e.target.value)
                  startCamera(e.target.value)
                }}
              >
                <option value="">Camera mặc định</option>
                {cameras.map((cam, idx) => (
                  <option key={cam.deviceId || idx} value={cam.deviceId}>
                    {cam.label || `Camera ${idx + 1}`}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {/* Manual SKU / Barcode Fallback */}
          <div className="swh-scan-manual">
            <p className="swh-scan-manual-title">
              Không có webcam hoặc cần tra nhanh? Nhập / chọn mã SKU thủ công:
            </p>
            <form className="swh-scan-manual-form" onSubmit={handleManualSubmit}>
              <Input
                list="swh-manual-sku-list"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Nhập mã Barcode / QR hoặc SKU (VD: WW2123, SW-CHAMSOC-004)…"
                aria-label="Nhập mã SKU hoặc barcode thủ công"
              />
              <datalist id="swh-manual-sku-list">
                {skuSuggestions.map((sku) => (
                  <option key={sku} value={sku} />
                ))}
              </datalist>
              <Button type="submit" disabled={!manualCode.trim()}>
                Tra cứu ngay
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  )
}
