import { expect, it } from 'vitest'
import {
  ModifierDoubleTapDetector,
  toModifierDoubleTapEvent,
  type ModifierKeyEventLike
} from './modifier-double-tap-detector'

it('cancels a release-confirmed double Shift when the second press types a capital', () => {
  const detector = new ModifierDoubleTapDetector()
  let now = 0
  const press = (type: ModifierKeyEventLike['type'], key = 'Shift') =>
    detector.process(
      toModifierDoubleTapEvent({ type, key, shift: type === 'keyDown' }),
      now++,
      true
    )

  press('keyDown')
  press('keyUp')
  expect(press('keyDown')).toBeNull()
  press('keyDown', 'A')
  press('keyUp', 'A')
  expect(press('keyUp')).toBeNull()

  press('keyDown')
  press('keyUp')
  expect(press('keyDown')).toBeNull()
  expect(press('keyUp')).toEqual({ modifier: 'Shift' })
})
