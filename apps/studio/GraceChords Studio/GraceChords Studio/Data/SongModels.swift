//
//  SongModels.swift
//  GraceChords Studio
//
//  Rows of public.songs, shaped to match what packages/core's songsRepo.js selects
//  (plus the columns apps/mobile's library widens the list query with). Column
//  names are snake_case in Postgres and PostgREST's decoder does no key
//  conversion, hence the explicit CodingKeys.
//
//  `created_at` stays a String: nothing here formats or compares dates, and
//  keeping it opaque avoids depending on PostgREST's date-decoding strategy.
//

import Foundation

/// Publication state of a row in `public.songs`.
///
/// Two cases, matching the `songs_status_check` constraint. `public.personal_songs`
/// has four ('draft','submitted','published','archived') because it feeds the
/// submission/review queue; this column deliberately does not.
enum SongStatus: String, Codable, Hashable, CaseIterable {
    case draft
    case published

    /// An unrecognised value decodes as `.published` rather than throwing. The
    /// column is NOT NULL DEFAULT 'published' and every pre-existing row is live
    /// content, so if a future migration adds a third state the failure mode is a
    /// song shown as published — not a library that refuses to decode.
    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = SongStatus(rawValue: raw) ?? .published
    }
}

struct SongDuplicateCandidate: Codable {
    let slug: String
    let title: String
    let artist: String?
    let status: SongStatus
    let chordproContent: String?

    enum CodingKeys: String, CodingKey {
        case slug, title, artist, status
        case chordproContent = "chordpro_content"
    }
}

struct SongDuplicateMatch: Decodable, Identifiable {
    let slug: String
    let title: String
    let artist: String?
    let status: SongStatus
    let titleMatch: Bool
    let lyricsSimilarity: Double

    var id: String { slug }

    var reason: String {
        if titleMatch && lyricsSimilarity > 0 { return "Matching title and lyrics" }
        return titleMatch ? "Matching title" : "Matching lyrics"
    }

    var reviewURL: URL? {
        let path = status == .draft ? "portal/editor" : "songs"
        return URL(string: "https://www.gracechords.com/\(path)")?.appendingPathComponent(slug)
    }
}

/// A library row — everything except the ChordPro body.
struct SongListItem: Codable, Identifiable, Hashable {
    let id: String
    let slug: String
    let title: String
    let artist: String?
    let defaultKey: String?
    let timeSignature: String?
    let tags: [String]?
    let tempo: Int?
    let createdAt: String?
    /// Only editor+ ever receives `.draft` rows — the `songs_select` policy filters
    /// them out for everyone else, so a non-editor's list is published-only without
    /// the client asking for that.
    let status: SongStatus

    var isDraft: Bool { status == .draft }

    let language: String?

    let songGroupID: String?

    enum CodingKeys: String, CodingKey {
        case id, slug, title, artist, tags, tempo, status
        case songGroupID = "song_group_id"
        case language
        case defaultKey = "default_key"
        case timeSignature = "time_signature"
        case createdAt = "created_at"
    }
}

/// A single song including its renderable body.
struct SongDetail: Codable, Identifiable, Hashable {
    let id: String
    let slug: String
    let title: String
    let artist: String?
    let defaultKey: String?
    let timeSignature: String?
    let tempo: Int?
    let chordproContent: String?
    let status: SongStatus

    var isDraft: Bool { status == .draft }

    let language: String?

    let songGroupID: String?

    enum CodingKeys: String, CodingKey {
        case id, slug, title, artist, tempo, status
        case songGroupID = "song_group_id"
        case language
        case defaultKey = "default_key"
        case timeSignature = "time_signature"
        case chordproContent = "chordpro_content"
    }
}

/// Every authoring-relevant column of a song, for the editor.
///
/// Wider than `SongDetail` because the editor owns fields the viewer never reads
/// (tags, country, language, YouTube id, pptx url). Mirrors the column set
/// `packages/core/src/songs/songAuthoring.ts` maps to and from, so a song written
/// here and one written by the web editor carry the same fields.
struct SongEditable: Codable, Identifiable, Hashable {
    let id: String
    let slug: String
    let title: String
    let artist: String?
    let defaultKey: String?
    let tempo: Int?
    let timeSignature: String?
    let country: String?
    let youtubeID: String?
    let language: String?
    let pptxURL: String?
    let tags: [String]?
    let chordproContent: String?
    let status: SongStatus

    let songGroupID: String?

    enum CodingKeys: String, CodingKey {
        case id, slug, title, artist, tempo, country, language, tags, status
        case songGroupID = "song_group_id"
        case defaultKey = "default_key"
        case timeSignature = "time_signature"
        case youtubeID = "youtube_id"
        case pptxURL = "pptx_url"
        case chordproContent = "chordpro_content"
    }
}


extension SongListItem {
    var languageCode: String { language ?? "en" }
}

enum SongLanguages {
    static let labels = ["en": "English", "es": "Español", "ko": "한국어", "tr": "Türkçe", "ar": "العربية"]

    static func searchKey(_ text: String, language: String? = nil) -> String {
        let lower = language == "tr" ? text.lowercased(with: Locale(identifier: "tr")) : text.lowercased()
        return lower.precomposedStringWithCanonicalMapping
    }

    static func matchesSearch(_ text: String, query: String, language: String?) -> Bool {
        searchKey(text).contains(searchKey(query)) ||
            (language == "tr" && searchKey(text, language: "tr").contains(searchKey(query, language: "tr")))
    }

    static func searchLanguagePriority(query: String, local: String) -> (String) -> Int {
        let text = query.precomposedStringWithCanonicalMapping
        let inferred: String
        if text.range(of: #"\p{Hangul}"#, options: .regularExpression) != nil { inferred = "ko" }
        else if text.range(of: #"\p{Arabic}"#, options: .regularExpression) != nil { inferred = "ar" }
        else if text.rangeOfCharacter(from: CharacterSet(charactersIn: "ĞğİıŞş")) != nil { inferred = "tr" }
        else if text.rangeOfCharacter(from: CharacterSet(charactersIn: "Ññ¿¡")) != nil { inferred = "es" }
        else { inferred = local }
        return { language in language == inferred ? 0 : language == local ? 1 : 2 }
    }

    static func label(_ language: String?) -> String {
        let code = language ?? "en"
        return labels[code] ?? code.uppercased()
    }
}
