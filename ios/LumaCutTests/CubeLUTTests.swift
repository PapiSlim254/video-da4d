import XCTest
@testable import LumaCut

final class CubeLUTTests: XCTestCase {
    /// 2x2x2 LUT that inverts every channel.
    private let invert: String = {
        var t = "TITLE \"invert\"\nLUT_3D_SIZE 2\n"
        for b in 0..<2 { for g in 0..<2 { for r in 0..<2 { t += "\(1 - r) \(1 - g) \(1 - b)\n" } } }
        return t
    }()

    private func firstTriple(_ data: Data) -> [Float] {
        data.withUnsafeBytes { Array($0.bindMemory(to: Float.self).prefix(3)) }
    }

    func testStrengthMovesBetweenIdentityAndLUT() throws {
        let lut = try CubeLUT.parse(invert)
        // Entry 0 is input black: identity keeps 0, the full LUT makes it 1.
        let none = firstTriple(lut.cubeData(strength: 0))[0]
        let half = firstTriple(lut.cubeData(strength: 50))[0]
        let full = firstTriple(lut.cubeData(strength: 100))[0]
        XCTAssertLessThan(none, half)
        XCTAssertLessThan(half, full)
    }

    func testTruncatedLUTIsRejected() {
        XCTAssertThrowsError(try CubeLUT.parse("LUT_3D_SIZE 2\n0 0 0\n1 1 1\n"))
    }

    func testOneDimensionalLUTIsRejected() {
        XCTAssertThrowsError(try CubeLUT.parse("LUT_1D_SIZE 4\n0 0 0\n"))
    }
}
