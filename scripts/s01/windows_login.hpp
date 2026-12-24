#pragma once
#include "windows_transport.hpp"
#include <wincrypt.h>
#include <algorithm>
#include <array>
#include <memory>
#include <optional>
#include <string>
#include <vector>
#pragma comment(lib, "crypt32.lib")
#pragma comment(lib, "webauthn.lib")

namespace m2::s01 {
// Lab only. Only a trusted native caller may supply a server challenge.
// No localhost listener, browser cookies, credential persistence or role decisions.
struct Request {
    std::array<BYTE,32> challenge;
    std::vector<BYTE> id;
};
struct Response {
    std::string finish_body;
    Route diagnostic;
};
namespace detail {
inline std::string encode(const BYTE* data, DWORD size) {
    DWORD n=0;
    constexpr DWORD flags = CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF;
    if (!data || !size || !CryptBinaryToStringA(data,size,flags,nullptr,&n)) return {};
    std::string text(n,'\0');
    if (!CryptBinaryToStringA(data,size,flags,text.data(),&n)) return {};
    text.resize(n);
    while (!text.empty() && text.back()=='=') text.pop_back();
    std::replace(text.begin(),text.end(),'+','-');
    std::replace(text.begin(),text.end(),'/','_');
    return text;
}
inline std::optional<Response> request(HWND window, Request input,
        decltype(&WebAuthNAuthenticatorGetAssertion) get,
        decltype(&WebAuthNFreeAssertion) release) {
    if (!window || input.id.empty() || input.id.size()>1023) return {};
    const auto challenge=encode(input.challenge.data(),32);
    if (challenge.size()!=43) return {};
    std::string json=R"({"type":"webauthn.get","challenge":")"+challenge+
        R"(","origin":"https://mosa2-test.scharwerk.de","crossOrigin":false})";
    WEBAUTHN_CLIENT_DATA client{WEBAUTHN_CLIENT_DATA_CURRENT_VERSION,
        static_cast<DWORD>(json.size()),reinterpret_cast<PBYTE>(json.data()),WEBAUTHN_HASH_ALGORITHM_SHA_256};
    WEBAUTHN_CREDENTIAL cred{WEBAUTHN_CREDENTIAL_CURRENT_VERSION,
        static_cast<DWORD>(input.id.size()),input.id.data(),WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY};
    WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS opts{};
    opts.dwVersion=WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS_VERSION_1;
    opts.dwTimeoutMilliseconds=60000;
    opts.CredentialList={1,&cred};
    opts.dwAuthenticatorAttachment=WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM;
    opts.dwUserVerificationRequirement=WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED;
    PWEBAUTHN_ASSERTION raw=nullptr;
    HRESULT hr=get(window,L"mosa2-test.scharwerk.de",&client,&opts,&raw);
    std::unique_ptr<WEBAUTHN_ASSERTION,decltype(release)> owner(raw,release);
    if (hr!=S_OK || !raw || !raw->dwVersion || !raw->Credential.pbId ||
        raw->Credential.cbId!=cred.cbId ||
        !std::equal(input.id.begin(),input.id.end(),raw->Credential.pbId) ||
        !raw->pbAuthenticatorData || raw->cbAuthenticatorData<37 || raw->cbAuthenticatorData>8192 ||
        (raw->pbAuthenticatorData[32]&5)!=5 || !raw->cbSignature || raw->cbSignature>2048) return {};
    auto id=encode(cred.pbId,cred.cbId);
    auto auth=encode(raw->pbAuthenticatorData,raw->cbAuthenticatorData);
    auto sig=encode(raw->pbSignature,raw->cbSignature);
    auto data=encode(client.pbClientDataJSON,client.cbClientDataJSON);
    if (id.empty() || auth.empty() || sig.empty() || data.empty()) return {};
    return Response{R"({"op":"finish","credential":{"type":"public-key","authenticatorAttachment":"cross-platform","rawId":")"+
        id+R"(","response":{"clientDataJSON":")"+data+R"(","authenticatorData":")"+auth+
        R"(","signature":")"+sig+R"("}}})",used_route(hr,raw)};
}
}
// The caller must send finish_body in the initiating lab session for verification.
// A returned response alone is never a successful login.
inline std::optional<Response> login(HWND window,const Request& input) {
    return detail::request(window,input,WebAuthNAuthenticatorGetAssertion,WebAuthNFreeAssertion);
}
}
