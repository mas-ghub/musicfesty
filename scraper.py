# scraper.py - Complete version with enhanced debugging for finding missing artists

import requests
from bs4 import BeautifulSoup
import json
import time
from urllib.parse import urljoin, quote
import os
import re

# --- CONFIGURATION ---
BASE_URL = 'https://endoftheroadfestival.com'
LINEUP_URL = urljoin(BASE_URL, '/line-up/?pge=3')
HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
}
OUTPUT_JSON_PATH = 'data/artist-details.json'
IMAGE_FOLDER = 'data/artists/images'
AUDIO_FOLDER = 'data/artists/audio'

# API Keys (you'll need to register for these - they're free)
LASTFM_API_KEY = "YOUR_LASTFM_API_KEY"  # Get from https://www.last.fm/api
DEEZER_APP_ID = "YOUR_DEEZER_APP_ID"    # Get from https://developers.deezer.com/

def sanitize_filename(name):
    """Removes invalid characters to make a valid filename."""
    name = re.sub(r'[\\/*?:"<>|]', " ", name)
    return re.sub(r'\s+', ' ', name).strip()

def fetch_lastfm_tracks(artist_name, api_key):
    """
    Fetch top tracks from Last.fm API - provides metadata but no audio
    """
    if not api_key or api_key == "YOUR_LASTFM_API_KEY":
        return []
    
    print("  -> Searching Last.fm for top tracks...")
    try:
        url = f"http://ws.audioscrobbler.com/2.0/?method=artist.gettoptracks&artist={quote(artist_name)}&api_key={api_key}&format=json&limit=5"
        response = requests.get(url, headers=HEADERS, timeout=10)
        response.raise_for_status()
        data = response.json()
        
        tracks = []
        if 'toptracks' in data and 'track' in data['toptracks']:
            for track in data['toptracks']['track'][:5]:
                tracks.append({
                    'name': track.get('name', ''),
                    'playcount': track.get('playcount', 0),
                    'url': track.get('url', '')
                })
        return tracks
    except Exception as e:
        print(f"  -> WARN: Last.fm search failed for {artist_name}. Reason: {e}")
        return []

def fetch_deezer_tracks(artist_name):
    """
    Search Deezer for artist tracks - provides 30-second previews
    """
    print("  -> Searching Deezer for tracks...")
    try:
        # Search for artist
        search_url = f"https://api.deezer.com/search/artist?q={quote(artist_name)}&limit=1"
        response = requests.get(search_url, headers=HEADERS, timeout=10)
        response.raise_for_status()
        data = response.json()
        
        if not data.get('data'):
            return []
        
        artist_id = data['data'][0]['id']
        
        # Get top tracks for artist
        tracks_url = f"https://api.deezer.com/artist/{artist_id}/top?limit=5"
        response = requests.get(tracks_url, headers=HEADERS, timeout=10)
        response.raise_for_status()
        tracks_data = response.json()
        
        tracks = []
        for track in tracks_data.get('data', []):
            if track.get('preview'):  # Has 30-second preview
                tracks.append({
                    'id': track['id'],
                    'title': track['title'],
                    'preview_url': track['preview'],
                    'duration': track.get('duration', 30)
                })
        
        return tracks
    except Exception as e:
        print(f"  -> WARN: Deezer search failed for {artist_name}. Reason: {e}")
        return []

def fetch_itunes_tracks(artist_name):
    """
    Enhanced iTunes search with better artist matching
    """
    print("  -> Searching iTunes for tracks...")
    try:
        # Try multiple search strategies
        search_terms = [
            f'"{artist_name}"',  # Exact match
            artist_name,         # Regular search
            f"{artist_name} band",  # If it's a band
            f"{artist_name} music"  # General music search
        ]
        
        for search_term in search_terms:
            url = f"https://itunes.apple.com/search?term={quote(search_term)}&entity=song&limit=10"
            response = requests.get(url, headers=HEADERS, timeout=10)
            response.raise_for_status()
            data = response.json()
            
            results = data.get('results', [])
            # Filter results to match artist more closely
            filtered_results = []
            for result in results:
                artist_name_lower = artist_name.lower()
                result_artist_lower = result.get('artistName', '').lower()
                
                # Check for close match
                if (artist_name_lower in result_artist_lower or 
                    result_artist_lower in artist_name_lower or
                    artist_name_lower.replace('the ', '') == result_artist_lower.replace('the ', '')):
                    filtered_results.append(result)
            
            if filtered_results:
                return filtered_results[:5]  # Return best matches
        
        return []
    except Exception as e:
        print(f"  -> WARN: iTunes search failed for {artist_name}. Reason: {e}")
        return []

def download_audio_from_multiple_sources(artist_name):
    """
    Try multiple sources to get audio files for an artist
    Returns list of successfully downloaded tracks
    """
    local_tracks = []
    
    # Strategy 1: Try Deezer first (usually has good coverage)
    deezer_tracks = fetch_deezer_tracks(artist_name)
    for track in deezer_tracks:
        try:
            audio_url = track['preview_url']
            track_name = track['title']
            audio_filename = f"{sanitize_filename(artist_name)} - {sanitize_filename(track_name)}.mp3"
            local_audio_path = os.path.join(AUDIO_FOLDER, audio_filename).replace('\\', '/')
            
            print(f"  --> Downloading from Deezer: {track_name}...")
            audio_response = requests.get(audio_url, headers=HEADERS)
            audio_response.raise_for_status()
            with open(local_audio_path, 'wb') as f:
                f.write(audio_response.content)
            
            local_tracks.append({
                "trackName": track_name,
                "previewUrl": local_audio_path,
                "source": "deezer",
                "duration": track.get('duration', 30)
            })
        except Exception as e:
            print(f"  --> WARN: Failed to download from Deezer: '{track_name}'. Reason: {e}")
    
    # Strategy 2: If Deezer didn't work well, try iTunes
    if len(local_tracks) < 2:  # If we got less than 2 tracks from Deezer
        itunes_tracks = fetch_itunes_tracks(artist_name)
        for track in itunes_tracks:
            if 'previewUrl' in track and 'trackName' in track:
                # Skip if we already have this track
                if any(t['trackName'].lower() == track['trackName'].lower() for t in local_tracks):
                    continue
                    
                try:
                    audio_url = track['previewUrl']
                    track_name = track['trackName']
                    audio_filename = f"{sanitize_filename(artist_name)} - {sanitize_filename(track_name)}.m4a"
                    local_audio_path = os.path.join(AUDIO_FOLDER, audio_filename).replace('\\', '/')
                    
                    print(f"  --> Downloading from iTunes: {track_name}...")
                    audio_response = requests.get(audio_url, headers=HEADERS)
                    audio_response.raise_for_status()
                    with open(local_audio_path, 'wb') as f:
                        f.write(audio_response.content)
                    
                    local_tracks.append({
                        "trackName": track_name,
                        "previewUrl": local_audio_path,
                        "source": "itunes",
                        "duration": 30
                    })
                except Exception as e:
                    print(f"  --> WARN: Failed to download from iTunes: '{track_name}'. Reason: {e}")
    
    # Strategy 3: Get additional metadata from Last.fm (no audio, but useful info)
    lastfm_tracks = fetch_lastfm_tracks(artist_name, LASTFM_API_KEY)
    
    return local_tracks, lastfm_tracks

def scrape_festival_data():
    """
    Enhanced scraper with better debugging for artist detection
    """
    print("--- Starting Enhanced Multi-Source Audio Scraper ---")
    os.makedirs(IMAGE_FOLDER, exist_ok=True)
    os.makedirs(AUDIO_FOLDER, exist_ok=True)
    print("Created data folders.")
    
    print(f"Fetching main lineup from {LINEUP_URL}...")
    try:
        main_page_response = requests.get(LINEUP_URL, headers=HEADERS)
        main_page_response.raise_for_status()
    except requests.exceptions.RequestException as e:
        print(f"ERROR: Could not fetch main lineup page. {e}")
        return

    main_soup = BeautifulSoup(main_page_response.content, 'html.parser')
    
    # Get all artist links
    artist_links = main_soup.select('a.artistBlockLink')
    print(f"Found {len(artist_links)} artist links total.")
    
    # Debug: Check each link individually
    print("\n--- Scanning for all artists (including Daraa Tribes) ---")
    all_artists_found = []
    problem_artists = []
    
    for i, link in enumerate(artist_links, 1):
        try:
            # Get the href to help with debugging
            href = link.get('href', 'NO HREF')
            
            # Try to get the artist name
            title_elem = link.select_one('h4.artistBlock__title')
            
            if title_elem:
                # Get the raw text
                artist_name_raw = title_elem.get_text()
                # Also get stripped version
                artist_name = artist_name_raw.strip()
                
                # Debug output for specific artists
                if 'daraa' in artist_name.lower() or 'tribes' in artist_name.lower() or 'daraa' in href.lower():
                    print(f"\n*** FOUND DARAA TRIBES ***")
                    print(f"  Position: {i}")
                    print(f"  Raw name: '{artist_name_raw}'")
                    print(f"  Stripped name: '{artist_name}'")
                    print(f"  URL: {href}")
                    print(f"  Name length: {len(artist_name)}")
                    print(f"  Name bytes: {artist_name.encode('utf-8')}")
                
                all_artists_found.append({
                    'position': i,
                    'name': artist_name,
                    'url': href
                })
            else:
                print(f"WARNING: No title element found for link {i}: {href}")
                problem_artists.append({
                    'position': i,
                    'url': href,
                    'issue': 'No h4.artistBlock__title found'
                })
                
        except Exception as e:
            print(f"ERROR processing link {i}: {e}")
            problem_artists.append({
                'position': i,
                'url': link.get('href', 'unknown'),
                'issue': str(e)
            })
    
    # Print summary of all artists found
    print(f"\n--- Found {len(all_artists_found)} artists total ---")
    print("First 10 artists:")
    for artist in all_artists_found[:10]:
        print(f"  {artist['position']}: {artist['name']}")
    
    if problem_artists:
        print(f"\n--- {len(problem_artists)} Problem Artists ---")
        for problem in problem_artists:
            print(f"  Position {problem['position']}: {problem['issue']}")
    
    # Now process each artist
    print("\n--- Processing Artists ---")
    all_artist_data = {}
    successfully_processed = []
    failed_to_process = []

    for i, link in enumerate(artist_links, 1):
        try:
            # Get artist name with error checking
            title_elem = link.select_one('h4.artistBlock__title')
            if not title_elem:
                print(f"[{i}/{len(artist_links)}] Skipping - no title element")
                failed_to_process.append(f"Position {i}: No title element")
                continue
                
            artist_name = title_elem.get_text(strip=True)
            if not artist_name:
                print(f"[{i}/{len(artist_links)}] Skipping - empty artist name")
                failed_to_process.append(f"Position {i}: Empty name")
                continue
            
            artist_url = urljoin(BASE_URL, link.get('href', ''))
            
            # Special logging for Daraa Tribes
            if 'daraa' in artist_name.lower() or 'tribes' in artist_name.lower():
                print(f"\n[{i}/{len(artist_links)}] *** PROCESSING DARAA TRIBES: {artist_name} ***")
            else:
                print(f"\n[{i}/{len(artist_links)}] Processing: {artist_name}...")

            # Process the artist page
            artist_page_response = requests.get(artist_url, headers=HEADERS, timeout=15)
            artist_page_response.raise_for_status()
            artist_soup = BeautifulSoup(artist_page_response.content, 'html.parser')
            
            # Get bio
            bio_element = artist_soup.select_one('div.artistBiogInner div.content p')
            bio = bio_element.get_text(strip=True) if bio_element else "No biography available."

            # Get image
            image_element = artist_soup.select_one('img.JS--lazyLoad.banner__image')
            local_image_path = ""
            if image_element and image_element.get('data-src'):
                image_url = image_element['data-src']
                ext = os.path.splitext(image_url)[1] or '.jpg'
                safe_filename = f"{sanitize_filename(artist_name)}{ext}"
                local_image_path = os.path.join(IMAGE_FOLDER, safe_filename).replace('\\', '/')
                print(f"  -> Downloading image...")
                try:
                    img_response = requests.get(image_url, headers=HEADERS, timeout=10)
                    img_response.raise_for_status()
                    with open(local_image_path, 'wb') as f:
                        f.write(img_response.content)
                except Exception as img_error:
                    print(f"  -> Image download failed: {img_error}")
            else:
                print(f"  -> No image found")

            # Get audio
            local_tracks, lastfm_metadata = download_audio_from_multiple_sources(artist_name)
            
            print(f"  -> Downloaded {len(local_tracks)} audio tracks")

            # Store data
            all_artist_data[artist_name] = {
                "bio": bio,
                "image": local_image_path,
                "tracks": local_tracks,
                "lastfm_popular": lastfm_metadata,
                "audio_sources_tried": ["deezer", "itunes", "lastfm"]
            }
            
            successfully_processed.append(artist_name)
            
            # Special confirmation for Daraa Tribes
            if 'daraa' in artist_name.lower() or 'tribes' in artist_name.lower():
                print(f"  *** SUCCESSFULLY PROCESSED DARAA TRIBES ***")
            
            time.sleep(1)

        except Exception as e:
            print(f"  -> ERROR: Failed to process artist at position {i}. Error: {e}")
            failed_to_process.append(f"Position {i} ({artist_name if 'artist_name' in locals() else 'unknown'}): {e}")
            continue

    # Save results
    with open(OUTPUT_JSON_PATH, 'w', encoding='utf-8') as f:
        json.dump(all_artist_data, f, indent=2, ensure_ascii=False)

    # Save debug information
    debug_file = 'data/debug_artists.json'
    with open(debug_file, 'w', encoding='utf-8') as f:
        json.dump({
            "all_artists_found": [a['name'] for a in all_artists_found],
            "successfully_processed": successfully_processed,
            "failed_to_process": failed_to_process,
            "problem_artists": problem_artists
        }, f, indent=2, ensure_ascii=False)

    # Final check for Daraa Tribes
    print("\n--- Final Check for Daraa Tribes ---")
    daraa_in_found = any('daraa' in a['name'].lower() or 'tribes' in a['name'].lower() for a in all_artists_found)
    daraa_in_processed = any('daraa' in name.lower() or 'tribes' in name.lower() for name in successfully_processed)
    
    print(f"Daraa Tribes in initial scan: {daraa_in_found}")
    print(f"Daraa Tribes in processed: {daraa_in_processed}")
    
    if daraa_in_found and not daraa_in_processed:
        print("ERROR: Daraa Tribes was found but not processed!")
        # Check why
        for fail in failed_to_process:
            if 'daraa' in fail.lower() or 'tribes' in fail.lower():
                print(f"  Reason: {fail}")
    
    # Summary statistics
    total_artists = len(all_artist_data)
    artists_with_audio = sum(1 for data in all_artist_data.values() if data.get('tracks'))
    total_tracks = sum(len(data.get('tracks', [])) for data in all_artist_data.values())

    print("\n--- SCRAPING COMPLETE! ---")
    print(f"Database saved to: {OUTPUT_JSON_PATH}")
    print(f"Debug info saved to: {debug_file}")
    print(f"Images downloaded to: {IMAGE_FOLDER}")
    print(f"Audio downloaded to: {AUDIO_FOLDER}")
    print(f"\nStatistics:")
    print(f"- Total artist links found: {len(artist_links)}")
    print(f"- Successfully processed: {len(successfully_processed)}")
    print(f"- Failed to process: {len(failed_to_process)}")
    print(f"- Artists with audio: {artists_with_audio}")
    print(f"- Total audio tracks downloaded: {total_tracks}")

if __name__ == '__main__':
    scrape_festival_data()