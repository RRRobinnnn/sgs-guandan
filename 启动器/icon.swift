import CoreGraphics
import Foundation
import ImageIO

let source = try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
let output = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let polygons = source.components(separatedBy: "points=\"").dropFirst().map { entry -> CGPath in
    let path = CGMutablePath()
    for (i, point) in entry.prefix(while: { $0 != "\"" }).split(whereSeparator: { $0.isWhitespace }).enumerated() {
        let numbers = point.split(separator: ",").compactMap { Double($0) }
        let p = CGPoint(x: numbers[0], y: numbers[1])
        if i == 0 { path.move(to: p) } else { path.addLine(to: p) }
    }
    path.closeSubpath()
    return path
}
precondition(polygons.count == 2)

let colors = CGColorSpace(name: CGColorSpace.sRGB)!
let gold = CGColor(red: 247 / 255, green: 215 / 255, blue: 143 / 255, alpha: 1)
let brass = CGColor(red: 214 / 255, green: 163 / 255, blue: 77 / 255, alpha: 1)
let graphite = CGColor(red: 21 / 255, green: 36 / 255, blue: 33 / 255, alpha: 1)

for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
                                space: colors, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        let ratio = CGFloat(pixels) / 1024
        context.translateBy(x: 0, y: CGFloat(pixels))
        context.scaleBy(x: ratio, y: -ratio)
        let face = CGPath(roundedRect: CGRect(x: 98, y: 98, width: 828, height: 828),
                          cornerWidth: 185, cornerHeight: 185, transform: nil)
        context.saveGState()
        context.setShadow(offset: CGSize(width: 0, height: -10 * ratio), blur: 22 * ratio)
        context.setFillColor(graphite)
        context.addPath(face)
        context.fillPath()
        context.restoreGState()
        context.translateBy(x: 204, y: 212)
        context.scaleBy(x: 5, y: 5)
        for (path, color) in zip(polygons, [gold, brass]) {
            context.setFillColor(color)
            context.addPath(path)
            context.fillPath()
        }
        let name = "icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
        let url = output.appendingPathComponent(name)
        let destination = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(destination, context.makeImage()!, nil)
        precondition(CGImageDestinationFinalize(destination))
    }
}
