#include "../../scripts/s01/windows_login.hpp"
#include <cassert>
#include <cstdio>
using namespace m2::s01;
static WEBAUTHN_ASSERTION answer{};
static unsigned released=0, calls=0;
static HRESULT result=S_OK;
static void WINAPI dispose(PWEBAUTHN_ASSERTION p) {assert(p==&answer); ++released;}
static HRESULT WINAPI fixture(HWND,LPCWSTR rp,PCWEBAUTHN_CLIENT_DATA client,
        PCWEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS opts,PWEBAUTHN_ASSERTION* out) {
    ++calls;
    assert(!wcscmp(rp,L"mosa2-test.scharwerk.de"));
    assert(opts->CredentialList.cCredentials==1 && opts->dwTimeoutMilliseconds==60000);
    assert(opts->dwUserVerificationRequirement==WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED);
    assert(opts->dwAuthenticatorAttachment==WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM);
    auto json=std::string(reinterpret_cast<char*>(client->pbClientDataJSON),client->cbClientDataJSON);
    assert(json==R"({"type":"webauthn.get","challenge":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","origin":"https://mosa2-test.scharwerk.de","crossOrigin":false})");
    *out=&answer;
    return result;
}
int main() {
    // Resolve real Windows entry points, never ask CI to open a security prompt.
    assert(WebAuthNGetApiVersionNumber()>0);
    assert(!login(nullptr,Request{}));
    Request input{};
    auto call=[&](){return detail::request(reinterpret_cast<HWND>(1),input,fixture,dispose);};
    assert(!call() && !calls);
    input.id={0xfb,0xff};
    BYTE id[]={0xfb,0xff}, data[37]={}, sig[]={1,2};
    data[32]=5;
    answer.dwVersion=4;
    answer.Credential.pbId=id; answer.Credential.cbId=2;
    answer.pbAuthenticatorData=data; answer.cbAuthenticatorData=37;
    answer.pbSignature=sig; answer.cbSignature=2;
    answer.dwUsedTransport=64;
    auto first=call();
    assert(first && first->diagnostic==Route::smart_card);
    assert(first->finish_body.find(R"("rawId":"-_8")")!=std::string::npos);
    assert(first->finish_body.find(R"("signature":"AQI")")!=std::string::npos);
    answer.dwUsedTransport=2;
    auto second=call();
    assert(second && second->diagnostic==Route::nfc && second->finish_body==first->finish_body);
    id[0]=1; assert(!call()); id[0]=0xfb;
    data[32]=1; assert(!call()); data[32]=5;
    answer.cbAuthenticatorData=12; assert(!call()); answer.cbAuthenticatorData=37;
    result=E_ABORT; assert(!call());
    assert(calls==6 && released==calls);
    std::puts("Windows login adapter fixtures PASS");
}
