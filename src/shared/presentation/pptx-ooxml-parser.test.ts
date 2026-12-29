import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PRESENTATION_SETTINGS,
  isPresentationFilePath,
  resolvePresentationSettings
} from './presentation-types'
import { parsePptxBytes } from './pptx-ooxml-parser'
import { decodeXmlEntities } from './pptx-xml-parser'

function buildSamplePptxBytes(): Uint8Array {
  const presentationXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
    <p:sldId id="257" r:id="rId2"/>
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`

  const presRels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`

  const themeXml = `<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <a:themeElements>
    <a:clrScheme name="Custom">
      <a:dk1><a:srgbClr val="112233"/></a:dk1>
      <a:lt1><a:srgbClr val="FAFAFA"/></a:lt1>
      <a:accent1><a:srgbClr val="0055CC"/></a:accent1>
    </a:clrScheme>
  </a:themeElements>
</a:theme>`

  const slideLayoutXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="10" name="Title Placeholder"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="635000" y="508000"/><a:ext cx="10922000" cy="1143000"/></a:xfrm></p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sldLayout>`

  const slide1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody>
          <a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="3600" b="1"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:rPr><a:t>季度技术规划</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:grpSp>
        <p:nvGrpSpPr><p:cNvPr id="30" name="Group 1"/></p:nvGrpSpPr>
        <p:grpSpPr>
          <a:xfrm>
            <a:off x="1270000" y="2540000"/><a:ext cx="5080000" cy="2540000"/>
            <a:chOff x="0" y="0"/><a:chExt cx="2540000" cy="1270000"/>
          </a:xfrm>
        </p:grpSpPr>
        <p:sp>
          <p:nvSpPr><p:cNvPr id="31" name="Grouped Card"/></p:nvSpPr>
          <p:spPr>
            <a:xfrm><a:off x="127000" y="127000"/><a:ext cx="1270000" cy="635000"/></a:xfrm>
            <a:solidFill><a:srgbClr val="EFF6FF"/></a:solidFill>
          </p:spPr>
          <p:txBody><a:p><a:r><a:t>组合内卡片</a:t></a:r></a:p></p:txBody>
        </p:sp>
      </p:grpSp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="32" name="Inherited"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:blipFill><a:blip r:embed="rId3"/></a:blipFill></p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`

  const slide1Rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`

  const notesSlide1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
        <p:txBody><a:p><a:r><a:t>这是第一页演讲者备注</a:t></a:r></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:notes>`

  const slide2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="40" name="Metrics Table"/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="635000" y="1270000"/><a:ext cx="10160000" cy="2540000"/></p:xfrm>
        <a:graphic><a:graphicData>
          <a:tbl>
            <a:tblGrid><a:gridCol w="5080000"/><a:gridCol w="5080000"/></a:tblGrid>
            <a:tr h="508000">
              <a:tc><a:txBody><a:p><a:r><a:rPr b="1"/><a:t>指标</a:t></a:r></a:p></a:txBody></a:tc>
              <a:tc><a:txBody><a:p><a:r><a:rPr b="1"/><a:t>目标</a:t></a:r></a:p></a:txBody></a:tc>
            </a:tr>
            <a:tr h="508000">
              <a:tc><a:txBody><a:p><a:r><a:t>首屏耗时</a:t></a:r></a:p></a:txBody></a:tc>
              <a:tc><a:txBody><a:p><a:r><a:t>&lt; 1.2s</a:t></a:r></a:p></a:txBody></a:tc>
            </a:tr>
          </a:tbl>
        </a:graphicData></a:graphic>
      </p:graphicFrame>
      <mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <mc:Choice Requires="a14"><p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="127000" cy="127000"/></a:xfrm></p:spPr></p:sp></mc:Choice>
        <mc:Fallback>
          <p:sp>
            <p:nvSpPr><p:cNvPr id="41" name="Equation"/></p:nvSpPr>
            <p:spPr>
              <a:xfrm><a:off x="127000" y="254000"/><a:ext cx="381000" cy="508000"/></a:xfrm>
              <a:blipFill><a:blip r:embed="rId2"/></a:blipFill>
            </p:spPr>
            <p:txBody><a:p><a:r><a:rPr><a:noFill/></a:rPr><a:t>${'\u00a0'}</a:t></a:r></a:p></p:txBody>
          </p:sp>
        </mc:Fallback>
      </mc:AlternateContent>
    </p:spTree>
  </p:cSld>
</p:sld>`

  return zipSync({
    'ppt/presentation.xml': strToU8(presentationXml),
    'ppt/_rels/presentation.xml.rels': strToU8(presRels),
    'ppt/theme/theme1.xml': strToU8(themeXml),
    'ppt/slideLayouts/slideLayout1.xml': strToU8(slideLayoutXml),
    'ppt/slides/slide1.xml': strToU8(slide1Xml),
    'ppt/slides/_rels/slide1.xml.rels': strToU8(slide1Rels),
    'ppt/notesSlides/notesSlide1.xml': strToU8(notesSlide1Xml),
    'ppt/slides/_rels/slide2.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>'
    ),
    'ppt/media/image1.png': new Uint8Array([137, 80, 78, 71]),
    'ppt/slides/slide2.xml': strToU8(slide2Xml)
  })
}

describe('pptx-ooxml-parser', () => {
  it('recognizes supported presentation extensions case-insensitively', () => {
    expect(isPresentationFilePath('/docs/deck.pptx')).toBe(true)
    expect(isPresentationFilePath('C:\\slides\\DECK.PPTM')).toBe(true)
    expect(isPresentationFilePath('show.ppsx')).toBe(true)
    expect(isPresentationFilePath('legacy.ppt')).toBe(false)
    expect(isPresentationFilePath('report.pdf')).toBe(false)
  })

  it('parses slides, inherited placeholder geometry, group affine transforms, tables, and notes', () => {
    const result = parsePptxBytes(buildSamplePptxBytes())
    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    const { presentation } = result
    expect(presentation.slideWidthPt).toBe(960)
    expect(presentation.slideHeightPt).toBe(540)
    expect(presentation.slides).toHaveLength(2)

    const slide1 = presentation.slides[0]
    expect(slide1.backgroundColor).toBe('#FAFAFA')
    expect(slide1.notesText).toBe('这是第一页演讲者备注')
    expect(slide1.shapes).toHaveLength(3)
    expect(slide1.shapes[2]).toMatchObject({ id: '32', rect: slide1.shapes[0].rect })

    const title = slide1.shapes[0]
    expect(title.id).toBe('2')
    expect(title.textSummary).toBe('季度技术规划')
    expect(title.rect).toEqual({ x: 50, y: 40, w: 860, h: 90 })
    expect(title.paragraphs?.[0]?.runs[0]?.color).toBe('#0055CC')

    const grouped = slide1.shapes[1]
    expect(grouped.id).toBe('31')
    expect(grouped.parentGroupId).toBe('30')
    expect(grouped.rect).toEqual({ x: 120, y: 220, w: 200, h: 100 })

    const slide2 = presentation.slides[1]
    expect(slide2.shapes).toHaveLength(2)
    expect(slide2.shapes[1]).toMatchObject({
      id: '41',
      kind: 'image',
      imageDataUrl: 'data:image/png;base64,iVBORw==',
      rect: { x: 10, y: 20, w: 30, h: 40 }
    })
    const tableShape = slide2.shapes[0]
    expect(tableShape.kind).toBe('table')
    expect(tableShape.table?.rows).toHaveLength(2)
    expect(tableShape.table?.rows[1]?.cells[1]?.text).toBe('< 1.2s')
  })

  it('returns explicit error reasons for empty, corrupt, encrypted, and malformed pptx inputs', () => {
    const empty = parsePptxBytes(new Uint8Array(0))
    expect(empty.ok).toBe(false)
    if (!empty.ok) {
      expect(empty.errorCode).toBe('empty')
    }

    const notZip = parsePptxBytes(strToU8('plain text not a pptx'))
    expect(notZip.ok).toBe(false)
    if (!notZip.ok) {
      expect(notZip.errorCode).toBe('not_zip')
    }

    const ole2 = parsePptxBytes(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))
    expect(ole2.ok).toBe(false)
    if (!ole2.ok) {
      expect(ole2.errorCode).toBe('encrypted')
    }

    const encryptedZip = parsePptxBytes(zipSync({ EncryptedPackage: strToU8('cipher') }))
    expect(encryptedZip.ok).toBe(false)
    if (!encryptedZip.ok) {
      expect(encryptedZip.errorCode).toBe('encrypted')
    }

    const missingPres = parsePptxBytes(zipSync({ 'ppt/slides/slide1.xml': strToU8('<p:sld/>') }))
    expect(missingPres.ok).toBe(false)
    if (!missingPres.ok) {
      expect(missingPres.errorCode).toBe('missing_presentation_xml')
    }
  })

  it('rejects zip-bomb archives exceeding entry count or uncompressed size limits', () => {
    const manyEntries: Record<string, Uint8Array> = {}
    for (let i = 0; i < 2001; i += 1) {
      manyEntries[`entry-${i}.txt`] = new Uint8Array([65])
    }
    const tooMany = parsePptxBytes(zipSync(manyEntries, { level: 0 }))
    expect(tooMany.ok).toBe(false)
    if (!tooMany.ok) {
      expect(tooMany.errorCode).toBe('too_large')
    }

    const hugeEntry = zipSync(
      { 'ppt/media/bomb.bin': new Uint8Array(33 * 1024 * 1024) },
      { level: 9 }
    )
    const entryTooBig = parsePptxBytes(hugeEntry)
    expect(entryTooBig.ok).toBe(false)
    if (!entryTooBig.ok) {
      expect(entryTooBig.errorCode).toBe('too_large')
    }

    const chunk26Mb = new Uint8Array(26 * 1024 * 1024)
    const totalBomb = zipSync(
      {
        'ppt/media/a.bin': chunk26Mb,
        'ppt/media/b.bin': chunk26Mb,
        'ppt/media/c.bin': chunk26Mb,
        'ppt/media/d.bin': chunk26Mb,
        'ppt/media/e.bin': chunk26Mb
      },
      { level: 9 }
    )
    const totalTooBig = parsePptxBytes(totalBomb)
    expect(totalTooBig.ok).toBe(false)
    if (!totalTooBig.ok) {
      expect(totalTooBig.errorCode).toBe('too_large')
    }
  })

  it('ignores out-of-range numeric XML entities instead of throwing RangeError', () => {
    expect(decodeXmlEntities('&#x110000;&#99999999;&#x41;&#66;')).toBe('&#x110000;&#99999999;AB')
  })

  it('resolves presentation settings defaults and overrides cleanly', () => {
    expect(resolvePresentationSettings(undefined)).toEqual(DEFAULT_PRESENTATION_SETTINGS)
    expect(
      resolvePresentationSettings({
        presentationPreviewEnabled: false,
        presentationDefaultRenderMode: 'office-hd',
        presentationShowHotspotsByDefault: false
      })
    ).toEqual({
      presentationPreviewEnabled: false,
      presentationDefaultRenderMode: 'office-hd',
      presentationShowHotspotsByDefault: false
    })
  })
})
