import AppKit
import Foundation

func generateIcon(sourcePath: String, outputPath: String, appName: String) throws {
    let pixels = 1024
    let side = CGFloat(pixels)
    guard let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixels,
        pixelsHigh: pixels,
        bitsPerSample: 8,
        samplesPerPixel: 3,
        hasAlpha: false,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ), let context = NSGraphicsContext(bitmapImageRep: bitmap) else {
        throw NSError(domain: "CoCreateAppsIcon", code: 1, userInfo: [NSLocalizedDescriptionKey: "Could not create the 1024x1024 icon canvas."])
    }

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    context.imageInterpolation = .high
    NSColor.white.setFill()
    NSRect(x: 0, y: 0, width: side, height: side).fill()

    if sourcePath.isEmpty {
        NSColor(calibratedRed: 32.0 / 255.0, green: 48.0 / 255.0, blue: 64.0 / 255.0, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: side, height: side).fill()
        let initial = String(appName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(1)).uppercased()
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        (initial as NSString).draw(
            in: NSRect(x: 0, y: 145, width: side, height: 735),
            withAttributes: [.font: NSFont.systemFont(ofSize: 600, weight: .bold), .foregroundColor: NSColor.white, .paragraphStyle: paragraph]
        )
    } else {
        guard let image = NSImage(contentsOfFile: sourcePath), image.size.width > 0, image.size.height > 0 else {
            throw NSError(domain: "CoCreateAppsIcon", code: 2, userInfo: [NSLocalizedDescriptionKey: "Configured artwork could not be decoded: \(sourcePath)"])
        }
        let scale = min(side / image.size.width, side / image.size.height)
        let width = image.size.width * scale
        let height = image.size.height * scale
        image.draw(in: NSRect(x: (side - width) / 2, y: (side - height) / 2, width: width, height: height), from: .zero, operation: .sourceOver, fraction: 1)
    }

    context.flushGraphics()
    NSGraphicsContext.restoreGraphicsState()
    guard let data = bitmap.representation(using: .png, properties: [:]) else {
        throw NSError(domain: "CoCreateAppsIcon", code: 3, userInfo: [NSLocalizedDescriptionKey: "Could not encode the generated application icon."])
    }
    try data.write(to: URL(fileURLWithPath: outputPath), options: .atomic)
}

do {
    guard CommandLine.arguments.count == 4 else {
        throw NSError(domain: "CoCreateAppsIcon", code: 4, userInfo: [NSLocalizedDescriptionKey: "Expected source path, output path, and application name."])
    }
    try generateIcon(sourcePath: CommandLine.arguments[1], outputPath: CommandLine.arguments[2], appName: CommandLine.arguments[3])
} catch {
    fputs("iOS app icon generation failed: \(error.localizedDescription)\n", stderr)
    exit(1)
}
