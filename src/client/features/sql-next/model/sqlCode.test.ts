import { addSelectAll } from './sqlCode'

describe('addSelectAll', () => {
  it('adds * after SELECT', () => {
    expect(addSelectAll('SELECT\nFROM t')).toBe('SELECT *\nFROM t')
  })

  it('skips leading comments such as @filter preambles', () => {
    expect(addSelectAll('-- @filter x {"type":"text"}\n/* SELECT */ SELECT\nFROM t')).toBe(
      '-- @filter x {"type":"text"}\n/* SELECT */ SELECT *\nFROM t',
    )
  })
})
