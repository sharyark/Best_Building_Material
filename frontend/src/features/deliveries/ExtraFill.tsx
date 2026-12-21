import { Button, Checkbox, Col, Segmented } from 'antd'
import { useCallback } from 'react'
import { useWatch, type Control, type UseFormGetValues, type UseFormSetValue } from 'react-hook-form'
import { useLookups } from '@/api/lookups'
import type { Loading, Material, Vehicle } from '@/api/types'
import { MoneyInput } from '@/components/DecimalInput'
import { EntitySelect, optionsOf } from '@/components/EntitySelect'
import { Field } from '@/components/Field'
import { useTripPay } from '@/hooks/useTripPay'
import { useVehicleDriver } from '@/hooks/useVehicleDriver'
import type { DeliveryForm } from '@/lib/schemas'

interface Props {
  control: Control<DeliveryForm>
  setValue: UseFormSetValue<DeliveryForm>
  getValues: UseFormGetValues<DeliveryForm>
  index: number
  material: Material
  /** Loose material (sand, crush) may go in by bucket; blocks and bags only by hand. */
  loose: boolean
  /** Loads of this material on the trolley: one bucket fill each (half a trolley is still one). */
  loads: number
  date: string | undefined
  editing: boolean
  /** The challan's own driver: a hand fill may give him an extra sum. */
  driverId: number | null | undefined
  loaders: Vehicle[]
  /** The bucket filler to offer first: the one on the challan's own fill, else the one used last time. */
  preferredLoaderId: number | null | undefined
}

/**
 * Optional "Fill by" for a material added on top of a trolley challan. It works exactly like the challan's own
 * fill: by bucket (the loader driver is suggested, can be changed, and is paid one trip per load) or by hand
 * (the challan's driver may be given an extra sum the munshi types).
 */
export function ExtraFill({ control, setValue, getValues, index, material, loose, loads, date, editing, driverId, loaders, preferredLoaderId }: Props) {
  const lookups = useLookups()
  const at = `extras.${index}` as const
  const [fillOn, loading, loaderVehicleId, loaderDriverId, handPaid] = useWatch({
    control,
    name: [`${at}.fill_on`, `${at}.loading`, `${at}.loader_vehicle_id`, `${at}.loader_driver_id`, `${at}.hand_paid`],
  })
  const bucket = Boolean(fillOn) && loading === 'bucket'
  const trips = Math.max(1, Math.ceil(loads - 1e-9))

  // These hooks may hand back the same value on every render. The row lives inside the watched `extras`, so
  // writing an unchanged value would re-render the whole form and call them again, without end: write only changes.
  const setLoaderDriver = useCallback((id: number | null) => {
    if ((getValues(`${at}.loader_driver_id`) ?? null) !== id) setValue(`${at}.loader_driver_id`, id)
  }, [getValues, setValue, at])
  const loaderDriver = useVehicleDriver({
    vehicleId: bucket ? loaderVehicleId : null, date, driverId: loaderDriverId, setDriver: setLoaderDriver, editing, role: 'operator', free: true,
  })
  const setLoaderPay = useCallback((v: string) => {
    if ((getValues(`${at}.loader_pay`) ?? '') !== v) setValue(`${at}.loader_pay`, v)
  }, [getValues, setValue, at])
  const loaderPay = useTripPay({ driverId: bucket ? loaderDriverId : null, trips, setTripPay: setLoaderPay, editing })

  function choose(v: Loading) {
    setValue(`${at}.loading`, v)
    if (v === 'bucket') {
      setValue(`${at}.hand_paid`, false)
      setValue(`${at}.hand_fill_pay`, '')
      const pick = loaders.find((l) => l.id === preferredLoaderId) ?? (loaders.length === 1 ? loaders[0] : undefined)
      if (pick) setValue(`${at}.loader_vehicle_id`, pick.id)
    } else {
      setValue(`${at}.loader_vehicle_id`, null)
      setValue(`${at}.loader_driver_id`, null)
      setValue(`${at}.loader_pay`, '')
      loaderDriver.release()
    }
  }
  function open() {
    setValue(`${at}.fill_on`, true)
    choose(loose ? 'bucket' : 'hand')
  }
  function close() {
    choose('hand')
    setValue(`${at}.fill_on`, false)
    setValue(`${at}.loading`, null)
    setValue(`${at}.hand_paid`, false)
    setValue(`${at}.hand_fill_pay`, '')
  }

  if (!fillOn) {
    return (
      <Col xs={24}>
        <Button type="link" size="small" className="extra-fill-toggle" onClick={open}>+ Fill by (optional)</Button>
      </Col>
    )
  }
  const driverName = driverId ? lookups.staffById.get(driverId)?.name ?? 'The driver' : null
  return (
    <>
      <Col xs={24} sm={12} xl={6}>
        <Field control={control} name={`${at}.loading`} label={`${material.name} filled by`}
          extra={<Button type="link" size="small" className="extra-fill-toggle" onClick={close}>Remove fill</Button>}>
          {(f) => (
            <Segmented id={f.id} block value={f.value ?? ''} onChange={(v) => choose(v as Loading)}
              options={[{ value: 'bucket', label: 'Bucket (loader)', disabled: !loose }, { value: 'hand', label: 'Hand' }]} />
          )}
        </Field>
      </Col>
      {bucket && loaders.length > 0 && (
        <Col xs={12} sm={6} xl={5}>
          <Field control={control} name={`${at}.loader_vehicle_id`} label={`${material.name}: bucket filler`}>
            {(f) => (
              <EntitySelect id={f.id} options={optionsOf(loaders)} value={f.value} placeholder="Select bucket filler"
                onChange={(v) => { loaderDriver.release(); f.onChange(v); if (!v) setValue(`${at}.loader_driver_id`, null) }} />
            )}
          </Field>
        </Col>
      )}
      {bucket && (
        <Col xs={12} sm={6} xl={5}>
          <Field control={control} name={`${at}.loader_driver_id`} label={`${material.name}: loader driver`} required extra={loaderDriver.hint}>
            {(f) => <EntitySelect id={f.id} {...loaderDriver.selectProps} value={f.value} onChange={(v) => { loaderDriver.onPick(); f.onChange(v) }} />}
          </Field>
        </Col>
      )}
      {bucket && loaderDriverId && (
        <Col xs={12} sm={6} xl={4}>
          <Field control={control} name={`${at}.loader_pay`} label={`${material.name}: loader trip pay`} extra={loaderPay.rateNote}>
            {(f) => <MoneyInput {...f} value={f.value ?? ''} onChange={(v) => { loaderPay.onType(); f.onChange(v) }} />}
          </Field>
        </Col>
      )}
      {fillOn && loading === 'hand' && driverName && (
        <Col xs={24} sm={12} xl={6}>
          <Field control={control} name={`${at}.hand_paid`} label={`${material.name}: extra for the driver (optional)`}>
            {(f) => <Checkbox id={f.id} checked={f.value} onChange={(e) => f.onChange(e.target.checked)}>{driverName} filled it by hand</Checkbox>}
          </Field>
        </Col>
      )}
      {fillOn && loading === 'hand' && driverName && handPaid && (
        <Col xs={12} sm={6} xl={4}>
          <Field control={control} name={`${at}.hand_fill_pay`} label={`${material.name}: hand fill pay`} required extra="Goes to the driver's khata">
            {(f) => <MoneyInput {...f} value={f.value ?? ''} autoFocus />}
          </Field>
        </Col>
      )}
      {loaderDriver.modal}
    </>
  )
}
