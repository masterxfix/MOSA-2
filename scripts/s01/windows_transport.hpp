#pragma once
#include <windows.h>
#include <webauthn.h>

// Diagnostic only. Do not copy credential data or derive access rights here.
// Call before WebAuthNFreeAssertion, with the result of the same native operation.
namespace m2::s01 {
enum class Route { unknown, nfc, smart_card };
enum class Position { unknown, on_reader, inserted };
enum class Observation { unavailable, mismatch, consistent_nfc, consistent_smart_card };

inline Route used_route(HRESULT result, const WEBAUTHN_ASSERTION* assertion) noexcept {
    if (result != S_OK || !assertion ||
        assertion->dwVersion < WEBAUTHN_ASSERTION_VERSION_4)
        return Route::unknown;
    switch (assertion->dwUsedTransport) {
    case WEBAUTHN_CTAP_TRANSPORT_NFC: return Route::nfc;
    case WEBAUTHN_CTAP_TRANSPORT_SMART_CARD: return Route::smart_card;
    default: return Route::unknown; // includes mixed flags, USB and missing values
    }
}

inline Observation compare(Route route, Position position) noexcept {
    if (route == Route::unknown || position == Position::unknown)
        return Observation::unavailable;
    if (route == Route::nfc && position == Position::on_reader)
        return Observation::consistent_nfc;
    if (route == Route::smart_card && position == Position::inserted)
        return Observation::consistent_smart_card;
    return Observation::mismatch;
}
}
