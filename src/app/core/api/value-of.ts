import { Resource } from '@angular/core';

/**
 * What a resource holds, or undefined while it has nothing. Reading the value of one whose request failed throws, and
 * a secondary call that fails must not take the whole page with it.
 */
export function valueOf<T>(resource: Resource<T | undefined>): T | undefined {
  return resource.hasValue() ? resource.value() : undefined;
}
