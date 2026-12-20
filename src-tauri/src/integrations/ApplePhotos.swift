import AppKit
import Photos
import UniformTypeIdentifiers

private enum PhotoError: String, Error {
    case accessDenied, unavailable, cancelled
}

private func authorize(request: Bool) throws {
    var status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    if status == .notDetermined && request {
        let done = DispatchSemaphore(value: 0)
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { _ in done.signal() }
        done.wait()
        status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    }
    guard status == .authorized || status == .limited else { throw PhotoError.accessDenied }
}

private func album(_ id: String) throws -> PHAssetCollection {
    guard let collection = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [id], options: nil).firstObject
    else { throw PhotoError.unavailable }
    return collection
}

private func writable(_ collection: PHAssetCollection) -> Bool {
    collection.assetCollectionSubtype == .albumRegular && collection.canPerform(.addContent)
}

private func albums() -> [[String: Any]] {
    var result: [[String: Any]] = []
    for type in [PHAssetCollectionType.album, .smartAlbum] {
        let collections = PHAssetCollection.fetchAssetCollections(with: type, subtype: .any, options: nil)
        collections.enumerateObjects { collection, _, _ in
            guard let name = collection.localizedTitle,
                  ![.smartAlbumAllHidden, .smartAlbumUserLibrary, .smartAlbumVideos].contains(collection.assetCollectionSubtype)
            else { return }
            result.append(["id": collection.localIdentifier, "name": name, "writable": writable(collection)])
        }
    }
    return result
}

private let listingLock = NSLock()
private var listing: (id: String, assets: PHFetchResult<PHAsset>)?

private func assetsForPage(_ id: String, offset: Int) throws -> PHFetchResult<PHAsset> {
    listingLock.lock()
    defer { listingLock.unlock() }
    if offset > 0, let listing, listing.id == id { return listing.assets }
    let options = PHFetchOptions()
    options.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)
    options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
    let assets = try id.isEmpty ? PHAsset.fetchAssets(with: options) : PHAsset.fetchAssets(in: album(id), options: options)
    listing = (id, assets)
    return assets
}

private func page(_ id: String, offset: Int, limit: Int) throws -> [String: Any] {
    let assets = try assetsForPage(id, offset: offset)
    let range = min(offset, assets.count)..<min(offset + limit, assets.count)
    let photos = range.compactMap { index -> [String: Any]? in
        autoreleasepool {
            let item = assets.object(at: index)
            guard !item.isHidden, let (_, name) = try? originalResource(item) else { return nil }
            return ["id": item.localIdentifier, "name": name, "date": item.creationDate?.timeIntervalSince1970 ?? 0]
        }
    }
    return ["photos": photos, "next": range.upperBound, "total": assets.count]
}

private func photo(_ id: String) throws -> PHAsset {
    guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject,
          asset.mediaType == .image, !asset.isHidden else { throw PhotoError.unavailable }
    return asset
}

private func thumbnail(_ asset: PHAsset, target: URL) throws -> Int {
    let options = PHImageRequestOptions()
    options.isSynchronous = true
    options.resizeMode = .exact
    options.deliveryMode = .highQualityFormat
    options.isNetworkAccessAllowed = true
    var result: Data?
    PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 540, height: 540),
                                         contentMode: .aspectFit, options: options) { image, _ in
        if let cgImage = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) {
            result = NSBitmapImageRep(cgImage: cgImage).representation(using: .jpeg, properties: [.compressionFactor: 0.83])
        }
    }
    guard let result else { throw PhotoError.unavailable }
    try result.write(to: target, options: .atomic)
    return result.count
}

private func originalResource(_ asset: PHAsset) throws -> (PHAssetResource, String) {
    let photos = PHAssetResource.assetResources(for: asset).filter { $0.type == .photo || $0.type == .alternatePhoto }
    let raw = photos.first { UTType($0.uniformTypeIdentifier)?.conforms(to: .rawImage) == true }
    guard let resource = raw ?? photos.first(where: { $0.type == .photo }) else { throw PhotoError.unavailable }
    let name = (resource.originalFilename as NSString).lastPathComponent
    guard !name.isEmpty, !name.hasPrefix("."), !name.contains("?vc=") else { throw PhotoError.unavailable }
    return (resource, name)
}

private func original(_ asset: PHAsset, target: URL) throws -> String {
    let (resource, name) = try originalResource(asset)
    guard target.lastPathComponent == name else { throw PhotoError.unavailable }
    let directory = target.deletingLastPathComponent()
    let files = FileManager.default
    if files.fileExists(atPath: target.path) { return target.path }
    try files.createDirectory(at: directory, withIntermediateDirectories: true)
    let partial = directory.appendingPathComponent("." + UUID().uuidString)
    defer { try? files.removeItem(at: partial) }
    let options = PHAssetResourceRequestOptions()
    options.isNetworkAccessAllowed = true
    let done = DispatchSemaphore(value: 0)
    var failure: Error?
    PHAssetResourceManager.default().writeData(for: resource, toFile: partial, options: options) { error in
        failure = error
        done.signal()
    }
    done.wait()
    if let failure { throw failure }
    do {
        try files.moveItem(at: partial, to: target)
    } catch CocoaError.fileWriteFileExists where files.fileExists(atPath: target.path) {}
    return target.path
}

private func deletePhotos(_ identifiers: String) throws {
    let ids = try JSONDecoder().decode([String].self, from: Data(identifiers.utf8))
    let assets = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
    guard !ids.isEmpty, assets.count == ids.count else { throw PhotoError.unavailable }
    for index in 0..<assets.count {
        let asset = assets.object(at: index)
        guard asset.mediaType == .image, !asset.isHidden, asset.canPerform(.delete) else {
            throw PhotoError.unavailable
        }
    }
    do {
        try PHPhotoLibrary.shared().performChangesAndWait {
            PHAssetChangeRequest.deleteAssets(assets)
        }
    } catch let error as NSError where error.code == NSUserCancelledError {
        throw PhotoError.cancelled
    }
}

private func saveCopy(_ url: URL, albumID: String) throws {
    let destination = try albumID.isEmpty ? nil : album(albumID)
    if let destination, !writable(destination) { throw PhotoError.unavailable }
    var queued = false
    try PHPhotoLibrary.shared().performChangesAndWait {
        let change = destination.flatMap { PHAssetCollectionChangeRequest(for: $0) }
        guard destination == nil || change != nil else { return }
        let creation = PHAssetCreationRequest.forAsset()
        creation.addResource(with: .photo, fileURL: url, options: nil)
        if let change, let item = creation.placeholderForCreatedAsset {
            change.addAssets([item] as NSArray)
        }
        queued = true
    }
    if !queued { throw PhotoError.unavailable }
}

@_cdecl("rapidraw_photos")
public func rapidrawPhotos(_ operation: UnsafePointer<CChar>, _ identifier: UnsafePointer<CChar>,
                           _ path: UnsafePointer<CChar>, _ offset: UInt32, _ limit: UInt32) -> UnsafeMutablePointer<CChar>? {
    autoreleasepool {
        let action = String(cString: operation)
        let id = String(cString: identifier)
        let response: [String: Any]
        do {
            try authorize(request: action == "albums")
            let value: Any
            switch action {
            case "albums": value = albums()
            case "page": value = try page(id, offset: Int(offset), limit: Int(limit))
            case "thumbnail": value = try thumbnail(photo(id), target: URL(fileURLWithPath: String(cString: path)))
            case "open": value = try original(photo(id), target: URL(fileURLWithPath: String(cString: path)))
            case "delete":
                try deletePhotos(id)
                value = true
            case "save":
                try saveCopy(URL(fileURLWithPath: String(cString: path)), albumID: id)
                value = true
            default: throw PhotoError.unavailable
            }
            response = ["value": value]
        } catch {
            response = ["error": (error as? PhotoError)?.rawValue ?? error.localizedDescription]
        }
        guard let json = try? JSONSerialization.data(withJSONObject: response) else { return nil }
        return strdup(String(decoding: json, as: UTF8.self))
    }
}
