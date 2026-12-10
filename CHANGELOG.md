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
