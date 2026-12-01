import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { fetchJson, useTheme } from './kit';
import { Field, P } from './ui';

/**
 * Choosing a district at checkout.
 *
 * React Native has no dropdown of its own, and 116 districts is far too many to
 * scroll through anyway, so this is a filter box over a list. Typing "liv" finds
 * Livingstone in two taps, which is faster than a picker wheel and works the same
 * on both platforms.
 *
 * The province is shown beside each district because several names are easy to
 * confuse, and because somebody who is not sure of their district usually knows
 * their province.
 */

export type Place = { id: string; province: string; district: string };

export default function DistrictPicker({ value, onChange }: { value: string; onChange: (placeId: string) => void }) {
  const { theme } = useTheme();
  const [places, setPlaces] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    void fetchJson<{ places: Place[] }>('/api/places').then((data) => setPlaces(data?.places ?? []));
  }, []);

  const chosen = places.find((place) => place.id === value);
  const matches = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const found = needle
      ? places.filter((place) => `${place.district} ${place.province}`.toLowerCase().includes(needle))
      : places;
    return found.slice(0, 40);
  }, [places, filter]);

  if (!open) {
    return (
      <View style={{ marginTop: 12 }}>
        <Text style={{ color: theme.muted, fontSize: 13, marginBottom: 6 }}>District</Text>
        <Pressable
          onPress={() => setOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={chosen ? `District: ${chosen.district}. Change it.` : 'Choose your district'}
          style={{ borderWidth: 1, borderColor: theme.line, borderRadius: 12, padding: 14 }}
        >
          <Text style={{ color: chosen ? theme.ink : theme.muted, fontSize: 16 }}>
            {chosen ? `${chosen.district}, ${chosen.province}` : 'Choose your district'}
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ marginTop: 12, borderWidth: 1, borderColor: theme.line, borderRadius: 12, padding: 12 }}>
      <Field label="District" value={filter} onChangeText={setFilter} placeholder="Start typing, for example Kitwe" autoFocus />
      <ScrollView style={{ maxHeight: 260, marginTop: 8 }} keyboardShouldPersistTaps="handled">
        {matches.map((place) => (
          <Pressable
            key={place.id}
            accessibilityRole="button"
            onPress={() => { onChange(place.id); setOpen(false); setFilter(''); }}
            style={{ paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: theme.line }}
          >
            <Text style={{ color: theme.ink, fontSize: 16 }}>{place.district}</Text>
            <Text style={{ color: theme.muted, fontSize: 13 }}>{place.province}</Text>
          </Pressable>
        ))}
        {!matches.length && <P muted>No district matches that. Try fewer letters.</P>}
      </ScrollView>
    </View>
  );
}
