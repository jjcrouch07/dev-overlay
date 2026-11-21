import Foundation
guard CommandLine.arguments.count == 2 else { FileHandle.standardError.write(Data("usage: trash <path>\n".utf8)); exit(2) }
do {
    try FileManager.default.trashItem(at: URL(fileURLWithPath: CommandLine.arguments[1]), resultingItemURL: nil)
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8)); exit(1)
}
