import { dialCodeFor, tidyPhoneInput, withDialCode } from '../src/auth/dialCode';

describe('country code', () => {
  test('comes from the phone region, including iOS overrides', () => {
    expect(dialCodeFor('en_MY')).toBe('+60');
    expect(dialCodeFor('en-IN')).toBe('+91');
    expect(dialCodeFor('zh-Hans_SG')).toBe('+65');
    expect(dialCodeFor('en_US@rg=inzzzz')).toBe('+91');
    expect(dialCodeFor('en')).toBe('');
  });

  test('a full number replaces the filled-in code and a local 0 is dropped', () => {
    expect(tidyPhoneInput('+60 +91 98765 43210', '+60')).toBe('+91 98765 43210');
    expect(tidyPhoneInput('+60 0', '+60')).toBe('+60 ');
    expect(tidyPhoneInput('+60 012 345', '+60')).toBe('+60 12 345');
    expect(withDialCode('012-345 6789', '+60')).toBe('+6012-345 6789');
    expect(withDialCode('+91 98765 43210', '+60')).toBe('+91 98765 43210');
  });
});
