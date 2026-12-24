#include "../../scripts/s01/windows_transport.hpp"
#include <cstdio>
using namespace m2::s01;
#define CHECK(x) do { if (!(x)) { std::printf("failed line %d\n", __LINE__); return 1; } } while (0)
int main() {
    // No browser, login, USB device or physical key involved.
    WEBAUTHN_ASSERTION a{};
    static_assert(WEBAUTHN_CTAP_TRANSPORT_NFC == 2);
    static_assert(WEBAUTHN_CTAP_TRANSPORT_SMART_CARD == 64);
    CHECK(used_route(S_OK,nullptr)==Route::unknown);
    a.dwUsedTransport=WEBAUTHN_CTAP_TRANSPORT_SMART_CARD;
    for (DWORD version=0;version<4;++version) {
        a.dwVersion=version;
        CHECK(used_route(S_OK,&a)==Route::unknown);
    }
    for (DWORD version=4;version<=WEBAUTHN_ASSERTION_CURRENT_VERSION;++version) {
        a.dwVersion=version;
        for (DWORD bits=0;bits<256;++bits) {
            a.dwUsedTransport=bits;
            CHECK(used_route(E_ABORT,&a)==Route::unknown);
            CHECK(used_route(S_FALSE,&a)==Route::unknown);
            auto route=used_route(S_OK,&a);
            CHECK(route==(bits==2 ? Route::nfc : bits==64 ? Route::smart_card : Route::unknown));
            CHECK(compare(route,Position::unknown)==Observation::unavailable);
            CHECK(compare(route,Position::inserted)==(bits==64 ? Observation::consistent_smart_card :
                    bits==2 ? Observation::mismatch : Observation::unavailable));
            CHECK(compare(route,Position::on_reader)==(bits==2 ? Observation::consistent_nfc :
                    bits==64 ? Observation::mismatch : Observation::unavailable));
        }
    }
    a.dwUsedTransport=0x80000040;
    CHECK(used_route(S_OK,&a)==Route::unknown);
    std::puts("S01 Windows synthetic assertions: PASS");
}
