## [3.5.1](https://github.com/CoCreateJS/apps/compare/v3.5.0...v3.5.1) (2027-01-01)


### Bug Fixes

* correct Windows native delegate types ([e5cbe77](https://github.com/CoCreateJS/apps/commit/e5cbe77c491665db4d0c81244adf7917cf33c790))

# [3.5.0](https://github.com/CoCreateJS/apps/compare/v3.4.0...v3.5.0) (2027-01-01)


### Features

* normalize application configuration and manifest metadata ([b014b81](https://github.com/CoCreateJS/apps/commit/b014b813b08e6fc7655b938709764ba474df6008))

# [3.4.0](https://github.com/CoCreateJS/apps/compare/v3.3.1...v3.4.0) (2026-12-31)


### Features

* add application artwork generation and platform artwork integration ([c1102d0](https://github.com/CoCreateJS/apps/commit/c1102d01ae5266ddd9e10c255e43d30bb55b4183))

## [3.3.1](https://github.com/CoCreateJS/apps/compare/v3.3.0...v3.3.1) (2026-12-30)


### Bug Fixes

* normalize Windows application path resolution ([dc64f30](https://github.com/CoCreateJS/apps/commit/dc64f3040630f9284f40184db76e06b66b5c5640))

# [3.3.0](https://github.com/CoCreateJS/apps/compare/v3.2.0...v3.3.0) (2026-12-30)


### Features

* support configurable native distribution output ([e34b6e1](https://github.com/CoCreateJS/apps/commit/e34b6e1cd3b4e58763e30dbe502ec0527115c935))

# [3.2.0](https://github.com/CoCreateJS/apps/compare/v3.1.1...v3.2.0) (2026-12-30)


### Features

* simplify explicit native platform selection ([b4a40e6](https://github.com/CoCreateJS/apps/commit/b4a40e6b083be585ec5640ea53e4b3932798e487))

## [3.1.1](https://github.com/CoCreateJS/apps/compare/v3.1.0...v3.1.1) (2026-12-29)


### Bug Fixes

* install package build dependencies before release ([5c3b9e6](https://github.com/CoCreateJS/apps/commit/5c3b9e67de5a591bae4419952b7187b7ab02c435))

# [3.1.0](https://github.com/CoCreateJS/apps/compare/v3.0.2...v3.1.0) (2026-12-29)


### Bug Fixes

* check unified configuration in platform doctor ([6a04ec6](https://github.com/CoCreateJS/apps/commit/6a04ec68ec090f73d848cb7c3277b8fb74735ced))
* reject synthetic native transport handshake events ([2884d15](https://github.com/CoCreateJS/apps/commit/2884d159f43e14474c358621fc9f0d0a3e7a541e))
* release pending native requests when their channel closes ([93ec89b](https://github.com/CoCreateJS/apps/commit/93ec89b324a764e86e6c8b92e909dc528d0dab9f))
* reload apps configuration for each preparation ([e4e7543](https://github.com/CoCreateJS/apps/commit/e4e7543a02e043c73b659ae36b044ed8aad15fcf))
* require WinGet only for missing Windows tools and verify SDK ([00ba042](https://github.com/CoCreateJS/apps/commit/00ba0425509ffb09c66a3160c427a5f7c1a89e2a))
* resolve and validate Android JDK 17 consistently ([db0a0b7](https://github.com/CoCreateJS/apps/commit/db0a0b779ba591edc5177b4f868a8aa289f3a640))
* verify Xcode initialization and iOS SDK availability ([3ff4f63](https://github.com/CoCreateJS/apps/commit/3ff4f6375ad21a61cd0c7e26b4a010441515aac9))


### Features

* activate Android native request execution pipeline ([587a97e](https://github.com/CoCreateJS/apps/commit/587a97eb50cffecc912aec73a31074252332b36e))
* adapt native message ports to existing Apps bridge ([dda833b](https://github.com/CoCreateJS/apps/commit/dda833be3e3d96ee17d67798e942fc78d1991ef1))
* add authorized native capability execution dispatcher ([6deb23a](https://github.com/CoCreateJS/apps/commit/6deb23a6dda1837dee5afb17fbedabb41d73fb2e))
* add native Android host activity ([8265e31](https://github.com/CoCreateJS/apps/commit/8265e3117eca276c45b946e21793e8cf099a3b7e))
* add native apps configuration to CoCreate config ([0ae939d](https://github.com/CoCreateJS/apps/commit/0ae939db72110d1358876b20e3c26e0487f463c3))
* add origin-targeted Android native message transport ([b37474e](https://github.com/CoCreateJS/apps/commit/b37474e06bdb134317dc7fa7c78d7fcfa583fc51))
* add shared native platform command dispatcher ([1efde22](https://github.com/CoCreateJS/apps/commit/1efde22b76232ffc9e2d1caf7e5e8d8c36beaeb3))
* **apps:** add authorized native evaluator ([9e3ecf2](https://github.com/CoCreateJS/apps/commit/9e3ecf27338290d2f859cf2aaeb108df103ccf2a))
* authorize configured HTTPS navigation in Android WebView ([66d0c62](https://github.com/CoCreateJS/apps/commit/66d0c62cfc26c802ea9ea622052debf84aeeb55c))
* bind Android native transport to WebView navigation lifecycle ([60f498b](https://github.com/CoCreateJS/apps/commit/60f498b052abf7978123d3d42bb6adf7d3977222))
* configure Android application from prepared app manifest ([87dffd5](https://github.com/CoCreateJS/apps/commit/87dffd5c0833e496f3775785d97a3cadb5614ab3))
* correlate native requests and deliver single-settlement responses ([08d114a](https://github.com/CoCreateJS/apps/commit/08d114aafe833ef2e170ab7fd363509d5b8f6dbd))
* declare Android host application manifest ([fcffbb1](https://github.com/CoCreateJS/apps/commit/fcffbb16133a5e67513785861bb403e2976c50d6))
* declare enabled native platforms in CoCreate configuration ([54df38b](https://github.com/CoCreateJS/apps/commit/54df38bda397e071a1d6949317de46bb17213cdb))
* expose unified native platform commands ([efd00bd](https://github.com/CoCreateJS/apps/commit/efd00bd7a69d8d7a3903d33b2b725f2ef7d57e71))
* include shared Utils MIME registry in prepared app manifest ([5254083](https://github.com/CoCreateJS/apps/commit/5254083f56ca3a9d228315bb90a6bd0e8282266d))
* initialize and release native transport in Android activity ([250128a](https://github.com/CoCreateJS/apps/commit/250128a3245a5f7b4452332cd4a55a679f01edc5))
* initialize native Android WebView lifecycle ([005d547](https://github.com/CoCreateJS/apps/commit/005d547c310ebe7809f119d4ec3250832cb3ffe7))
* integrate native message transport with Apps runtime lifecycle ([e11d6b2](https://github.com/CoCreateJS/apps/commit/e11d6b21b0e1c84fd32e8a83c418714ae976d992))
* load prepared application manifest in Android host ([af8219c](https://github.com/CoCreateJS/apps/commit/af8219c6bf8e5ae85dec85f6360f63810a88c8b5))
* load prepared web application in Android WebView ([818669a](https://github.com/CoCreateJS/apps/commit/818669aaebd9f0bc590a5b619ffbe2e45bb41197))
* load shared MIME registry in Android app configuration ([b3599af](https://github.com/CoCreateJS/apps/commit/b3599af7209c34b83a5e44d00d4e994557c8c933))
* notify native request receiver when a transport closes ([273c7ba](https://github.com/CoCreateJS/apps/commit/273c7ba734114e394d74376a0626cf4068f01a34))
* prepare remote HTTPS application entries alongside packaged assets ([cbe5cd2](https://github.com/CoCreateJS/apps/commit/cbe5cd2acdff329eabd9816ae25388b5daa82fad))
* recognize authorized remote entries in Android app configuration ([507de8a](https://github.com/CoCreateJS/apps/commit/507de8a085d6b486bd218c6e4a48febaca04651f))
* restrict Android WebView navigation to packaged app origin ([ec61041](https://github.com/CoCreateJS/apps/commit/ec61041e0bebf19aca98dfa9b89eeb4babdd7618))
* scaffold Android Gradle project settings ([a048fcd](https://github.com/CoCreateJS/apps/commit/a048fcdaca8d9cde1ce1b3a580f8a5c12db1482f))
* select native platforms from CoCreate configuration ([fea942f](https://github.com/CoCreateJS/apps/commit/fea942fda43d6a8e0261a9d0e9927857f22f1234))
* serialize native results using existing CoCreate response envelopes ([a32bf2f](https://github.com/CoCreateJS/apps/commit/a32bf2fd4fb76cab23e670d2c593c84d7d437527))
* serve packaged Android web assets through HTTPS origin ([dabcb55](https://github.com/CoCreateJS/apps/commit/dabcb55660f61c008ae35c5eae1969c4dc9a6ce0))

## [3.0.2](https://github.com/CoCreateJS/apps/compare/v3.0.1...v3.0.2) (2026-12-10)


### Bug Fixes

* update CoCreate dependency ranges ([6694e47](https://github.com/CoCreateJS/apps/commit/6694e472a864a588ee504281c9840d0328ec0ab0))

## [3.0.1](https://github.com/CoCreateJS/apps/compare/v3.0.0...v3.0.1) (2026-12-10)


### Bug Fixes

* update dependencies and release automation ([de62ed7](https://github.com/CoCreateJS/apps/commit/de62ed73c577fe00451b3ae0740d3914d441ea80))

# [3.0.0](https://github.com/CoCreateJS/apps/compare/v2.0.0...v3.0.0) (2026-12-04)


* feat!: use camelCase identity fields ([378d97d](https://github.com/CoCreateJS/apps/commit/378d97d83d5d3e3f800a5eb76cf09d61dad4e6b4))


### Bug Fixes

* standardize execute database payloads ([11b6641](https://github.com/CoCreateJS/apps/commit/11b66414c7ec60b5f4620e1e71fa99950a362da1))


### BREAKING CHANGES

* Replace organization_id and user_id contracts with organizationId and userId.

# [2.0.0](https://github.com/CoCreateJS/apps/compare/v1.0.0...v2.0.0) (2026-11-02)


### Features

* align CoCreate repository and package naming ([1e56d0c](https://github.com/CoCreateJS/apps/commit/1e56d0c91c77751dc9f097e2738a67b6696d6fbe))


### BREAKING CHANGES

* consumers must use the renamed CoCreate package and repository identities; the previous prefixed names are no longer supported.

# 1.0.0 (2026-10-31)


### Bug Fixes

* **ci:** enable automated device releases ([e98657c](https://github.com/CoCreateJS/CoCreate-apps/commit/e98657c31c048c6d6237e74cdd28305d084a9b47))
* **ci:** keep device builds out of automated workflow ([1a2246f](https://github.com/CoCreateJS/CoCreate-apps/commit/1a2246f337152323bd94b5cd5b5780b792ec7c98))


### Features

* initialize CoCreate Apps bridge ([1745073](https://github.com/CoCreateJS/CoCreate-apps/commit/1745073030971218cbdfd38ed128ea26dbebf8f8))

# Changelog

## Unreleased

- Create the CoCreate Apps shared API and device envelope bridge scaffold.

- Harden response correlation, transport errors, navigator installation, feature detection, and Contacts/Badging API adapters.
- Add explicit native bundles, app asset staging, environment diagnostics, and regression validation.
- Improve platform setup/build orchestration and replace template publishing automation with validation and distribution artifacts.
